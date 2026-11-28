use serde::Deserialize;
use std::collections::BTreeSet;

const JSON: &str = include_str!("../../desktop/electron/shared/dictionaryCatalog.json");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub entry_id: String,
    pub term: String,
    pub category: String,
    pub aliases: Vec<String>,
    pub definition: String,
    pub why_it_matters: String,
    pub sections: Vec<Section>,
    pub related_entry_ids: Vec<String>,
    keywords: Vec<String>,
}

#[derive(Deserialize)]
pub struct Section {
    pub title: String,
    pub body: String,
}

pub struct Dictionary {
    pub entries: Vec<Entry>,
    index: Vec<SearchTerms>,
}

struct SearchTerms {
    term: String,
    aliases: Vec<String>,
    keywords: Vec<String>,
    text: String,
}

impl Dictionary {
    pub fn load() -> serde_json::Result<Self> {
        let entries: Vec<Entry> = serde_json::from_str(JSON)?;
        let index = entries
            .iter()
            .map(|entry| {
                let text = [
                    entry.term.as_str(),
                    &entry.category,
                    &entry.definition,
                    &entry.why_it_matters,
                ]
                .into_iter()
                .chain(entry.aliases.iter().map(String::as_str))
                .chain(entry.keywords.iter().map(String::as_str))
                .chain(
                    entry
                        .sections
                        .iter()
                        .flat_map(|section| [section.title.as_str(), &section.body]),
                )
                .collect::<Vec<_>>()
                .join(" ")
                .to_lowercase();
                SearchTerms {
                    term: entry.term.to_lowercase(),
                    aliases: entry
                        .aliases
                        .iter()
                        .map(|alias| alias.to_lowercase())
                        .collect(),
                    keywords: entry
                        .keywords
                        .iter()
                        .map(|keyword| keyword.to_lowercase())
                        .collect(),
                    text,
                }
            })
            .collect();
        Ok(Self { entries, index })
    }

    pub fn index_of(&self, id: &str) -> Option<usize> {
        self.entries.iter().position(|entry| entry.entry_id == id)
    }

    pub fn categories(&self) -> BTreeSet<String> {
        self.entries
            .iter()
            .map(|entry| entry.category.clone())
            .collect()
    }

    pub fn search(&self, query: &str, category: Option<&str>) -> Vec<usize> {
        let query = query
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase();
        let mut results: Vec<_> = self
            .index
            .iter()
            .enumerate()
            .filter(|(index, _)| {
                category.is_none_or(|category| self.entries[*index].category == category)
            })
            .filter_map(|(index, terms)| {
                let rank = terms.rank(&query)?;
                Some((rank, terms.term.as_str(), index))
            })
            .collect();
        if !query.is_empty() {
            results.sort_unstable();
        }
        results.into_iter().map(|(_, _, index)| index).collect()
    }
}

impl SearchTerms {
    fn rank(&self, query: &str) -> Option<u8> {
        let rank = if query.is_empty() || self.term == query {
            0
        } else if self.term.starts_with(query) {
            10
        } else if self.aliases.iter().any(|alias| alias == query) {
            20
        } else if self.aliases.iter().any(|alias| alias.starts_with(query)) {
            25
        } else if self
            .keywords
            .iter()
            .any(|keyword| keyword.starts_with(query))
        {
            30
        } else if self.text.contains(query) {
            40
        } else if query.split(' ').all(|token| self.text.contains(token)) {
            50
        } else {
            return None;
        };
        Some(rank)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_catalog_matches_aliases_and_filters_by_category() {
        let dictionary = Dictionary::load().unwrap();
        let matches = dictionary.search("   rSi ", None);
        assert_eq!(
            dictionary.entries[matches[0]].term,
            "Relative Strength Index"
        );
        let matches = dictionary.search("rsi", Some("Technical Indicators"));
        assert!(
            matches
                .iter()
                .all(|index| dictionary.entries[*index].category == "Technical Indicators")
        );
        assert!(dictionary.search("a1b2c3d4e5", None).is_empty());
    }
}
