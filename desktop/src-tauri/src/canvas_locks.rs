//! In-memory per-work lock table for Design Canvas mutations.
//!
//! The SQLite connection already serializes writes, but this table gives each
//! work its own FIFO lock so concurrent mutations for the same work queue up
//! in arrival order while mutations for different works do not wait on each
//! other before reaching the store. Locks are reference-counted and pruned as
//! soon as no thread holds or waits on them, so the table stays bounded by the
//! number of in-flight works.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};

#[derive(Default)]
pub struct CanvasWorkLocks {
    locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
}

impl CanvasWorkLocks {
    /// Runs `run` while holding the lock for `work_id`.
    pub fn with_work_lock<T>(&self, work_id: &str, run: impl FnOnce() -> T) -> T {
        self.with_work_locks(&[work_id], run)
    }

    /// Runs `run` while holding the locks for every non-empty work id in
    /// `work_ids`. Keys are acquired in sorted order so multi-work operations
    /// (duplicate, asset copy) cannot deadlock against each other.
    pub fn with_work_locks<T>(&self, work_ids: &[&str], run: impl FnOnce() -> T) -> T {
        let mut keys: Vec<&str> = work_ids
            .iter()
            .map(|id| id.trim())
            .filter(|id| !id.is_empty())
            .collect();
        keys.sort_unstable();
        keys.dedup();
        if keys.is_empty() {
            return run();
        }

        let held: Vec<Arc<Mutex<()>>> = {
            let mut map = self.lock_map();
            prune_unused(&mut map);
            keys.iter()
                .map(|key| {
                    map.entry((*key).to_string())
                        .or_insert_with(|| Arc::new(Mutex::new(())))
                        .clone()
                })
                .collect()
        };

        // Acquire in sorted key order, then release in reverse order.
        let mut guards: Vec<MutexGuard<'_, ()>> = Vec::with_capacity(held.len());
        for lock in &held {
            guards.push(lock.lock().unwrap_or_else(|error| error.into_inner()));
        }
        let result = run();
        drop(guards);
        drop(held);

        let mut map = self.lock_map();
        prune_unused(&mut map);
        result
    }

    fn lock_map(&self) -> MutexGuard<'_, HashMap<String, Arc<Mutex<()>>>> {
        self.locks.lock().unwrap_or_else(|error| error.into_inner())
    }

    #[cfg(test)]
    pub(crate) fn tracked_keys(&self) -> usize {
        self.lock_map().len()
    }
}

/// Drops entries that are neither held nor awaited by another thread. The map
/// itself owns one reference, so `strong_count == 1` means the lock is idle.
fn prune_unused(map: &mut HashMap<String, Arc<Mutex<()>>>) {
    map.retain(|_, lock| Arc::strong_count(lock) > 1);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{mpsc, Barrier};
    use std::thread;
    use std::time::Duration;

    #[test]
    fn serializes_mutations_for_the_same_work() {
        let table = Arc::new(CanvasWorkLocks::default());
        let active = Arc::new(AtomicUsize::new(0));
        let max_active = Arc::new(AtomicUsize::new(0));
        let completed = Arc::new(AtomicUsize::new(0));
        let mut handles = Vec::new();
        for _ in 0..8 {
            let table = Arc::clone(&table);
            let active = Arc::clone(&active);
            let max_active = Arc::clone(&max_active);
            let completed = Arc::clone(&completed);
            handles.push(thread::spawn(move || {
                table.with_work_lock("work-1", || {
                    let now = active.fetch_add(1, Ordering::SeqCst) + 1;
                    max_active.fetch_max(now, Ordering::SeqCst);
                    thread::sleep(Duration::from_millis(5));
                    active.fetch_sub(1, Ordering::SeqCst);
                    completed.fetch_add(1, Ordering::SeqCst);
                });
            }));
        }
        for handle in handles {
            handle.join().unwrap();
        }
        assert_eq!(completed.load(Ordering::SeqCst), 8);
        assert_eq!(max_active.load(Ordering::SeqCst), 1);
        assert_eq!(table.tracked_keys(), 0);
    }

    #[test]
    fn different_works_run_concurrently() {
        let table = Arc::new(CanvasWorkLocks::default());
        let barrier = Arc::new(Barrier::new(2));
        let (done_tx, done_rx) = mpsc::channel();
        let mut handles = Vec::new();
        for work_id in ["work-a", "work-b"] {
            let table = Arc::clone(&table);
            let barrier = Arc::clone(&barrier);
            let done_tx = done_tx.clone();
            handles.push(thread::spawn(move || {
                table.with_work_lock(work_id, || {
                    barrier.wait();
                    done_tx.send(work_id).unwrap();
                });
            }));
        }
        drop(done_tx);
        // If the table serialized different works the barrier would never
        // release and this receive would time out.
        let first = done_rx.recv_timeout(Duration::from_secs(3)).unwrap();
        let second = done_rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert_ne!(first, second);
        for handle in handles {
            handle.join().unwrap();
        }
        assert_eq!(table.tracked_keys(), 0);
    }

    #[test]
    fn multi_work_locks_do_not_deadlock_and_prune() {
        let table = Arc::new(CanvasWorkLocks::default());
        let barrier = Arc::new(Barrier::new(2));
        let mut handles = Vec::new();
        for order in [["work-a", "work-b"], ["work-b", "work-a"]] {
            let table = Arc::clone(&table);
            let barrier = Arc::clone(&barrier);
            handles.push(thread::spawn(move || {
                barrier.wait();
                table.with_work_locks(&order, || {
                    thread::sleep(Duration::from_millis(2));
                });
            }));
        }
        for handle in handles {
            handle.join().unwrap();
        }
        assert_eq!(table.tracked_keys(), 0);
    }

    #[test]
    fn panic_releases_the_lock_and_prunes_later() {
        let table = Arc::new(CanvasWorkLocks::default());
        let panicking = Arc::clone(&table);
        let outcome = thread::spawn(move || {
            panicking.with_work_lock("work-1", || panic!("boom"));
        })
        .join();
        assert!(outcome.is_err());
        // The lock is free: another thread acquires it immediately and the
        // stale entry is pruned during acquisition.
        let done = Arc::new(AtomicUsize::new(0));
        let done_clone = Arc::clone(&done);
        table.with_work_lock("work-1", || {
            done_clone.fetch_add(1, Ordering::SeqCst);
        });
        assert_eq!(done.load(Ordering::SeqCst), 1);
        assert_eq!(table.tracked_keys(), 0);
    }

    #[test]
    fn empty_work_ids_run_without_tracking() {
        let table = CanvasWorkLocks::default();
        let value = table.with_work_locks(&["", "  "], || 42);
        assert_eq!(value, 42);
        assert_eq!(table.tracked_keys(), 0);
    }
}
