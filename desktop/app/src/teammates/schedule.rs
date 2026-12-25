use chrono::{DateTime, Datelike, Local, TimeZone, Timelike};
use serde_json::Value;

fn value_ms(v: &Value) -> Option<i64> {
    if let Some(n) = v.as_i64() {
        return Some(if n > 0 && n < 100_000_000_000 {
            n * 1000
        } else {
            n
        });
    }
    if let Some(s) = v.as_str() {
        if let Ok(n) = s.parse::<i64>() {
            return value_ms(&Value::from(n));
        }
        if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
            return Some(dt.timestamp_millis());
        }
    }
    None
}

pub fn once_scheduled_ms(schedule: &Value) -> Option<i64> {
    if schedule.get("type").and_then(Value::as_str) != Some("once") {
        return None;
    }
    for key in ["runAt", "at", "timestamp"] {
        if let Some(ms) = schedule.get(key).and_then(value_ms) {
            return Some(ms);
        }
    }
    None
}

fn interval_ms(schedule: &Value) -> i64 {
    if let Some(ms) = schedule
        .get("intervalMs")
        .or_else(|| schedule.get("everyMs"))
        .and_then(Value::as_i64)
    {
        return ms.max(10_000);
    }
    let mins = schedule
        .get("minutes")
        .or_else(|| schedule.get("intervalMinutes"))
        .or_else(|| schedule.get("every"))
        .and_then(Value::as_f64)
        .unwrap_or(30.0);
    ((mins.max(0.2)) * 60_000.0) as i64
}

fn parse_hhmm(schedule: &Value) -> (u32, u32) {
    let raw = schedule
        .get("time")
        .and_then(Value::as_str)
        .unwrap_or("09:00");
    let mut parts = raw.split(':');
    let h = parts
        .next()
        .and_then(|p| p.parse::<u32>().ok())
        .unwrap_or(9)
        .min(23);
    let m = parts
        .next()
        .and_then(|p| p.parse::<u32>().ok())
        .unwrap_or(0)
        .min(59);
    (h, m)
}

fn weekday_num(name: &str) -> Option<u32> {
    match name.trim().to_ascii_lowercase().as_str() {
        "sun" | "sunday" | "0" => Some(0),
        "mon" | "monday" | "1" => Some(1),
        "tue" | "tues" | "tuesday" | "2" => Some(2),
        "wed" | "wednesday" | "3" => Some(3),
        "thu" | "thur" | "thurs" | "thursday" | "4" => Some(4),
        "fri" | "friday" | "5" => Some(5),
        "sat" | "saturday" | "6" => Some(6),
        _ => None,
    }
}

fn allowed_weekdays(schedule_type: &str, schedule: &Value) -> Vec<u32> {
    if let Some(arr) = schedule.get("days").and_then(Value::as_array) {
        let days: Vec<u32> = arr
            .iter()
            .filter_map(|v| match v {
                Value::String(s) => weekday_num(s),
                Value::Number(n) => n.as_u64().map(|x| (x % 7) as u32),
                _ => None,
            })
            .collect();
        if !days.is_empty() {
            return days;
        }
    }
    match schedule_type {
        "weekdays" => vec![1, 2, 3, 4, 5],
        "weekly" => {
            let d = schedule
                .get("day")
                .or_else(|| schedule.get("weekday"))
                .and_then(|v| match v {
                    Value::String(s) => weekday_num(s),
                    Value::Number(n) => n.as_u64().map(|x| (x % 7) as u32),
                    _ => None,
                })
                .unwrap_or(1);
            vec![d]
        }
        _ => (0..7).collect(),
    }
}

fn once_target_ms(schedule: &Value, now_ms: i64) -> i64 {
    for key in ["at", "runAt", "timestamp"] {
        if let Some(ms) = schedule.get(key).and_then(value_ms) {
            return ms;
        }
    }
    if let Some(mins) = schedule
        .get("minutes")
        .or_else(|| schedule.get("inMinutes"))
        .and_then(Value::as_f64)
    {
        return now_ms + (mins.max(0.0) * 60_000.0) as i64;
    }
    now_ms
}

pub fn initial_next_run_at(schedule: &Value, now_ms: i64) -> Option<i64> {
    let kind = schedule
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or("interval");
    if kind == "once" {
        return Some(once_target_ms(schedule, now_ms).max(now_ms));
    }
    if kind == "interval" {
        let delay = if schedule
            .get("immediate")
            .and_then(Value::as_bool)
            .unwrap_or(true)
        {
            0
        } else {
            interval_ms(schedule)
        };
        return Some(now_ms + delay);
    }
    next_run_after(schedule, now_ms)
}

fn cron_field_matches(spec: &str, value: u32, min: u32, max: u32) -> bool {
    for part in spec.split(',') {
        let part = part.trim();
        if part.is_empty() {
            continue;
        }
        let (base, step) = match part.split_once('/') {
            Some((b, s)) => (b, s.parse::<u32>().ok().unwrap_or(1).max(1)),
            None => (part, 1),
        };
        if base == "*" {
            if (value - min).is_multiple_of(step) {
                return true;
            }
            continue;
        }
        if let Some((lo, hi)) = base.split_once('-') {
            let lo_n = lo.parse::<u32>().unwrap_or(min);
            let hi_n = hi.parse::<u32>().unwrap_or(max);
            if value >= lo_n && value <= hi_n && (value - lo_n).is_multiple_of(step) {
                return true;
            }
            continue;
        }
        if let Ok(n) = base.parse::<u32>() {
            if part.contains('/') {
                if value >= n && value <= max && (value - n).is_multiple_of(step) {
                    return true;
                }
            } else if n == value {
                return true;
            }
        }
    }
    false
}

fn cron_next(schedule: &Value, now_ms: i64) -> Option<i64> {
    let expr = schedule
        .get("expr")
        .or_else(|| schedule.get("cron"))
        .and_then(Value::as_str)?;
    let fields: Vec<&str> = expr.split_whitespace().collect();
    if fields.len() != 5 {
        return None;
    }
    let start_minute = now_ms / 60_000 * 60_000 + 60_000;
    for step in 0..(8 * 24 * 60) {
        let candidate_ms = start_minute + step * 60_000;
        let dt: DateTime<Local> = Local.timestamp_millis_opt(candidate_ms).single()?;
        let dow = dt.weekday().num_days_from_sunday();
        if cron_field_matches(fields[0], dt.minute(), 0, 59)
            && cron_field_matches(fields[1], dt.hour(), 0, 23)
            && cron_field_matches(fields[2], dt.day(), 1, 31)
            && cron_field_matches(fields[3], dt.month(), 1, 12)
            && (cron_field_matches(fields[4], dow, 0, 6)
                || (dow == 0 && cron_field_matches(fields[4], 7, 0, 7)))
        {
            return Some(candidate_ms);
        }
    }
    None
}

pub fn next_run_after(schedule: &Value, now_ms: i64) -> Option<i64> {
    let kind = schedule
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or("interval");
    match kind {
        "once" => None,
        "interval" => Some(now_ms + interval_ms(schedule)),
        "cron" => cron_next(schedule, now_ms),
        "daily" | "weekdays" | "weekly" => {
            let (h, m) = parse_hhmm(schedule);
            let allowed = allowed_weekdays(kind, schedule);
            let start_day = Local.timestamp_millis_opt(now_ms).single()?.date_naive();
            for offset in 0..=8 {
                let Some(day) = start_day.checked_add_days(chrono::Days::new(offset)) else {
                    break;
                };
                let weekday = day.weekday().num_days_from_sunday();
                if !allowed.contains(&weekday) {
                    continue;
                }
                let Some(naive_dt) = day.and_hms_opt(h, m, 0) else {
                    continue;
                };
                let ts = Local
                    .from_local_datetime(&naive_dt)
                    .earliest()
                    .map(|dt| dt.timestamp_millis());
                if let Some(ms) = ts {
                    if ms > now_ms {
                        return Some(ms);
                    }
                }
            }
            None
        }
        _ => Some(now_ms + interval_ms(schedule)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn interval_once_daily_weekdays_cron_next_runs() {
        let t0 = 1_766_000_000_000i64;
        assert_eq!(
            initial_next_run_at(&json!({ "type": "interval", "minutes": 10 }), t0),
            Some(t0)
        );
        assert_eq!(
            next_run_after(&json!({ "type": "interval", "minutes": 10 }), t0),
            Some(t0 + 600_000)
        );
        let once = json!({ "type": "once", "minutes": 5 });
        assert_eq!(initial_next_run_at(&once, t0), Some(t0 + 300_000));
        assert_eq!(next_run_after(&once, t0 + 300_000), None);

        let daily = next_run_after(&json!({ "type": "daily", "time": "08:30" }), t0).unwrap();
        assert!(daily > t0 && daily - t0 <= 24 * 3600 * 1000);
        let weekdays = next_run_after(&json!({ "type": "weekdays", "time": "08:30" }), t0).unwrap();
        let wd = Local
            .timestamp_millis_opt(weekdays)
            .unwrap()
            .weekday()
            .num_days_from_sunday();
        assert!((1..=5).contains(&wd));
        let cron = next_run_after(&json!({ "type": "cron", "expr": "*/15 * * * *" }), t0).unwrap();
        assert!(cron > t0 && cron <= t0 + 15 * 60_000);
        assert_eq!(
            cron_next(&json!({ "type": "cron", "expr": "bad cron" }), t0),
            None
        );
    }
}
