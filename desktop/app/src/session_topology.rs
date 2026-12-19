use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SessionNode {
    pub id: String,
    pub project: String,
    pub source_session_id: Option<String>,
    pub creation_source: Option<String>,
    pub parent_session_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NestedEntry {
    pub id: String,
    pub depth: usize,
    pub child_count: usize,
    pub children_collapsed: bool,
    pub is_last_child: bool,
    pub guide_continues: Vec<bool>,
}

pub fn children_by_source(nodes: &[SessionNode]) -> HashMap<String, Vec<String>> {
    let by_id: HashMap<&str, &SessionNode> =
        nodes.iter().map(|node| (node.id.as_str(), node)).collect();
    let mut children: HashMap<String, Vec<String>> = HashMap::new();
    for node in nodes {
        if let Some(creator) = nestable_creator(node, &by_id) {
            children
                .entry(creator.to_string())
                .or_default()
                .push(node.id.clone());
        }
    }
    children
}

pub fn children_by_parent(nodes: &[SessionNode]) -> HashMap<String, Vec<String>> {
    let mut children: HashMap<String, Vec<String>> = HashMap::new();
    for node in nodes {
        if let Some(parent) = node
            .parent_session_id
            .as_deref()
            .filter(|parent| !parent.is_empty())
        {
            children
                .entry(parent.to_string())
                .or_default()
                .push(node.id.clone());
        }
    }
    children
}

pub fn collect_descendants(children: &HashMap<String, Vec<String>>, root: &str) -> Vec<String> {
    let mut descendants = Vec::new();
    let mut visited = HashSet::from([root.to_string()]);
    let mut queue = vec![root.to_string()];
    let mut index = 0;
    while index < queue.len() {
        let parent = queue[index].clone();
        index += 1;
        for child in children.get(&parent).into_iter().flatten() {
            if visited.insert(child.clone()) {
                descendants.push(child.clone());
                queue.push(child.clone());
            }
        }
    }
    descendants
}

pub fn collect_subagent_descendants(nodes: &[SessionNode], root: &str) -> Vec<String> {
    collect_descendants(&children_by_parent(nodes), root)
}

pub fn nest_entries(
    nodes: &[SessionNode],
    collapsed: &HashSet<String>,
    detached: &HashSet<String>,
) -> Vec<NestedEntry> {
    let mut children = children_by_source(nodes);
    for node in nodes {
        if detached.contains(&node.id) {
            if let Some(creator) = &node.source_session_id {
                if let Some(siblings) = children.get_mut(creator) {
                    siblings.retain(|id| id != &node.id);
                }
            }
        }
    }
    let nested: HashSet<&str> = children.values().flatten().map(String::as_str).collect();
    let mut walker = Walker {
        children: &children,
        collapsed,
        visited: HashSet::new(),
        entries: Vec::new(),
    };
    for node in nodes
        .iter()
        .filter(|node| !nested.contains(node.id.as_str()))
    {
        walker.visit(&node.id, 0, &[], false);
    }
    for node in nodes {
        walker.visit(&node.id, 0, &[], false);
    }
    walker.entries
}

pub fn ancestor_chain(nodes: &[SessionNode], id: &str) -> Vec<String> {
    let by_id: HashMap<&str, &SessionNode> =
        nodes.iter().map(|node| (node.id.as_str(), node)).collect();
    let mut ancestors: Vec<String> = Vec::new();
    let mut current = by_id.get(id).copied();
    while let Some(node) = current {
        let Some(creator) = node
            .source_session_id
            .as_deref()
            .filter(|creator| !creator.is_empty())
        else {
            break;
        };
        if creator == id || ancestors.iter().any(|ancestor| ancestor == creator) {
            break;
        }
        ancestors.push(creator.to_string());
        current = by_id.get(creator).copied();
    }
    ancestors
}

fn nestable_creator<'a>(
    node: &'a SessionNode,
    by_id: &HashMap<&str, &SessionNode>,
) -> Option<&'a str> {
    let creator = node
        .source_session_id
        .as_deref()
        .filter(|creator| !creator.is_empty() && *creator != node.id)?;
    let parent = by_id.get(creator)?;
    if parent.project != node.project {
        return None;
    }
    Some(creator)
}

fn mark_hidden(id: &str, children: &HashMap<String, Vec<String>>, visited: &mut HashSet<String>) {
    if !visited.insert(id.to_string()) {
        return;
    }
    for child in children.get(id).into_iter().flatten() {
        mark_hidden(child, children, visited);
    }
}

struct Walker<'a> {
    children: &'a HashMap<String, Vec<String>>,
    collapsed: &'a HashSet<String>,
    visited: HashSet<String>,
    entries: Vec<NestedEntry>,
}

impl Walker<'_> {
    fn visit(&mut self, id: &str, depth: usize, guide_continues: &[bool], is_last_child: bool) {
        if !self.visited.insert(id.to_string()) {
            return;
        }
        let kids = self.children.get(id).map(Vec::as_slice).unwrap_or(&[]);
        let fold = !kids.is_empty() && self.collapsed.contains(id);
        self.entries.push(NestedEntry {
            id: id.to_string(),
            depth,
            child_count: kids.len(),
            children_collapsed: fold,
            is_last_child: depth > 0 && is_last_child,
            guide_continues: if depth > 0 {
                guide_continues.to_vec()
            } else {
                Vec::new()
            },
        });
        if fold {
            for child in kids {
                mark_hidden(child, self.children, &mut self.visited);
            }
            return;
        }
        let visible: Vec<&String> = kids
            .iter()
            .filter(|child| !self.visited.contains(child.as_str()))
            .collect();
        let mut child_guides = guide_continues.to_vec();
        if depth > 0 {
            child_guides.push(!is_last_child);
        }
        for (index, child) in visible.iter().enumerate() {
            self.visit(child, depth + 1, &child_guides, index == visible.len() - 1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(id: &str, source: Option<&str>) -> SessionNode {
        SessionNode {
            id: id.into(),
            project: "/project".into(),
            source_session_id: source.map(str::to_owned),
            creation_source: source.map(|_| "agent".into()),
            parent_session_id: None,
        }
    }

    fn ids(entries: &[NestedEntry]) -> Vec<&str> {
        entries.iter().map(|entry| entry.id.as_str()).collect()
    }

    fn set(ids: &[&str]) -> HashSet<String> {
        ids.iter().map(|id| id.to_string()).collect()
    }

    #[test]
    fn nest_entries_walks_multi_level_trees_in_dfs_order_with_stem_guides() {
        let entries = nest_entries(
            &[
                node("c1", Some("p")),
                node("p", None),
                node("g", Some("c1")),
                node("c2", Some("p")),
                node("other", None),
            ],
            &HashSet::new(),
            &HashSet::new(),
        );
        assert_eq!(ids(&entries), ["p", "c1", "g", "c2", "other"]);
        assert_eq!(
            entries.iter().map(|entry| entry.depth).collect::<Vec<_>>(),
            [0, 1, 2, 1, 0]
        );
        assert_eq!(entries[0].child_count, 2);
        assert_eq!(entries[1].child_count, 1);
        assert_eq!(
            entries
                .iter()
                .map(|entry| entry.is_last_child)
                .collect::<Vec<_>>(),
            [false, false, true, true, false]
        );
        assert_eq!(entries[2].guide_continues, [true]);
        assert!(entries[1].guide_continues.is_empty());
        assert!(entries.iter().all(|entry| !entry.children_collapsed));
    }

    #[test]
    fn nest_entries_keeps_legacy_children_without_a_creation_source() {
        let mut legacy = node("c", Some("p"));
        legacy.creation_source = None;
        let entries = nest_entries(&[node("p", None), legacy], &HashSet::new(), &HashSet::new());
        assert_eq!(ids(&entries), ["p", "c"]);
        assert_eq!(entries[1].depth, 1);
    }

    #[test]
    fn nest_entries_keeps_children_top_level_when_the_creator_is_absent() {
        let entries = nest_entries(&[node("c", Some("gone"))], &HashSet::new(), &HashSet::new());
        assert_eq!(ids(&entries), ["c"]);
        assert_eq!(entries[0].depth, 0);
        assert_eq!(entries[0].child_count, 0);
    }

    #[test]
    fn nest_entries_excludes_creators_in_another_project() {
        let mut parent = node("p", None);
        parent.project = "/other".into();
        let entries = nest_entries(
            &[parent, node("c", Some("p"))],
            &HashSet::new(),
            &HashSet::new(),
        );
        assert_eq!(ids(&entries), ["p", "c"]);
        assert!(entries.iter().all(|entry| entry.depth == 0));
    }

    #[test]
    fn nest_entries_survives_cycles_by_surfacing_them_top_level() {
        let entries = nest_entries(
            &[node("a", Some("b")), node("b", Some("a"))],
            &HashSet::new(),
            &HashSet::new(),
        );
        let mut seen = ids(&entries);
        seen.sort_unstable();
        assert_eq!(seen, ["a", "b"], "no cycle member may be lost");
        assert_eq!(entries[0].depth, 0, "the cycle surfaces at the top level");
    }

    #[test]
    fn nest_entries_keeps_self_links_top_level_without_children() {
        let entries = nest_entries(&[node("a", Some("a"))], &HashSet::new(), &HashSet::new());
        assert_eq!(ids(&entries), ["a"]);
        assert_eq!(entries[0].depth, 0);
        assert_eq!(entries[0].child_count, 0);
    }

    #[test]
    fn nest_entries_detached_children_keep_their_own_children() {
        let entries = nest_entries(
            &[node("p", None), node("c", Some("p")), node("g", Some("c"))],
            &HashSet::new(),
            &set(&["c"]),
        );
        assert_eq!(ids(&entries), ["p", "c", "g"]);
        assert_eq!(entries[1].depth, 0, "the pinned child detaches");
        assert_eq!(entries[2].depth, 1, "but keeps its own child");
        assert_eq!(entries[0].child_count, 0);
        assert_eq!(entries[1].child_count, 1);
    }

    #[test]
    fn nest_entries_hides_every_child_of_a_collapsed_parent() {
        let entries = nest_entries(
            &[
                node("p", None),
                node("c1", Some("p")),
                node("c2", Some("p")),
                node("g", Some("c1")),
            ],
            &set(&["p"]),
            &HashSet::new(),
        );
        assert_eq!(ids(&entries), ["p"]);
        assert!(entries[0].children_collapsed);
        assert_eq!(entries[0].child_count, 2, "the count survives the fold");
    }

    #[test]
    fn nest_entries_collapsed_subtrees_stay_hidden_while_unrelated_cycles_surface() {
        let entries = nest_entries(
            &[
                node("p", None),
                node("c1", Some("p")),
                node("g", Some("c1")),
                node("a", Some("b")),
                node("b", Some("a")),
            ],
            &set(&["p"]),
            &HashSet::new(),
        );
        assert_eq!(ids(&entries), ["p", "a", "b"]);
        assert!(entries[0].children_collapsed);
        assert_eq!(entries[0].child_count, 1);
    }

    #[test]
    fn children_by_source_counts_direct_children_per_creator() {
        let children = children_by_source(&[
            node("p", None),
            node("c1", Some("p")),
            node("c2", Some("p")),
            node("g", Some("c1")),
        ]);
        assert_eq!(children["p"], ["c1", "c2"]);
        assert_eq!(children["c1"], ["g"]);
        assert!(!children.contains_key("g"));
    }

    #[test]
    fn collect_descendants_walks_every_level_nearest_first_and_stops_at_cycles() {
        let children = HashMap::from([
            ("p".to_string(), vec!["c1".to_string(), "c2".to_string()]),
            ("c1".to_string(), vec!["g".to_string()]),
            ("g".to_string(), vec!["p".to_string()]),
        ]);
        assert_eq!(collect_descendants(&children, "p"), ["c1", "c2", "g"]);
        assert!(collect_descendants(&children, "absent").is_empty());
    }

    #[test]
    fn collect_subagent_descendants_follows_parent_links_not_source_links() {
        let mut root = node("root", None);
        root.parent_session_id = None;
        let mut child = node("child", Some("launcher"));
        child.parent_session_id = Some("root".into());
        let mut grandchild = node("grandchild", Some("child"));
        grandchild.parent_session_id = Some("child".into());
        let provenance_only = node("other", Some("root"));
        let nodes = [root, child, grandchild, provenance_only];
        assert_eq!(
            collect_subagent_descendants(&nodes, "root"),
            ["child", "grandchild"]
        );
        assert!(collect_subagent_descendants(&nodes, "other").is_empty());
    }

    #[test]
    fn collect_subagent_descendants_survives_self_and_cyclic_parent_links() {
        let mut a = node("a", None);
        a.parent_session_id = Some("b".into());
        let mut b = node("b", None);
        b.parent_session_id = Some("a".into());
        let mut self_link = node("s", None);
        self_link.parent_session_id = Some("s".into());
        assert_eq!(collect_subagent_descendants(&[a, b], "a"), ["b"]);
        assert!(collect_subagent_descendants(&[self_link], "s").is_empty());
    }

    #[test]
    fn ancestor_chain_lists_creators_nearest_first_and_stops_at_cycles() {
        let nodes = [
            node("p", None),
            node("c", Some("p")),
            node("g", Some("c")),
            node("x", Some("y")),
            node("y", Some("x")),
        ];
        assert_eq!(ancestor_chain(&nodes, "g"), ["c", "p"]);
        assert_eq!(ancestor_chain(&nodes, "x"), ["y"]);
        assert!(ancestor_chain(&nodes, "p").is_empty());
        assert!(ancestor_chain(&nodes, "absent").is_empty());
    }
}
