use crate::{articles_view::ArticlesPage, finance_view::FinancePage, markets_view::MarketsPage};
use budget_terminal_gpui::{
    backup::{self, Backup},
    dictionary::Dictionary,
    dictionary_state::{DictionaryState, Writer},
};
use gpui::{
    AnyElement, Context, Div, Entity, Focusable, FontWeight, PathPromptOptions, Role, ScrollHandle,
    SharedString, Stateful, Subscription, Window, div, prelude::*, px, rgb,
};
use gpui_ce_elements::editable_text::{EditableTextState, StringStorage, TextChanged, text_input};
use std::{path::PathBuf, sync::Arc};

// Mirrors the semantic palette in the Electron theme, per AGENTS.md.
const BG: u32 = 0x080b12;
pub(crate) const SURFACE: u32 = 0x0d1420;
pub(crate) const RAISED: u32 = 0x121b2b;
pub(crate) const HOVER: u32 = 0x172233;
pub(crate) const BORDER: u32 = 0x1e2b3f;
pub(crate) const STRONG: u32 = 0x2c3e59;
pub(crate) const TEXT: u32 = 0xd5dee9;
pub(crate) const MUTED: u32 = 0x7d8ea6;
pub(crate) const ACCENT: u32 = 0x2f6fd0;
pub(crate) const ACCENT_DIM: u32 = 0x1b3f7a;
pub(crate) const WARN: u32 = 0xd6b25e;

#[derive(Clone, Copy, PartialEq)]
enum Page {
    Portfolio,
    Finance,
    Charts,
    Dictionary,
    Articles,
    Settings,
}

impl Page {
    const ALL: [Self; 6] = [
        Self::Portfolio,
        Self::Finance,
        Self::Charts,
        Self::Dictionary,
        Self::Articles,
        Self::Settings,
    ];

    pub(crate) fn label(self) -> &'static str {
        match self {
            Self::Portfolio => "Portfolio",
            Self::Finance => "Personal Finance",
            Self::Charts => "Charts",
            Self::Dictionary => "Dictionary",
            Self::Articles => "Articles",
            Self::Settings => "Settings",
        }
    }
}

pub struct Terminal {
    page: Page,
    directory: PathBuf,
    backup: Option<Backup>,
    finance: Entity<FinancePage>,
    articles: Entity<ArticlesPage>,
    backup_error: Option<String>,
    busy: bool,
    portfolio: Option<String>,
    dictionary: Dictionary,
    charts: Entity<MarketsPage>,
    categories: Vec<String>,
    dictionary_state: DictionaryState,
    dictionary_writer: Arc<Writer>,
    dictionary_read_error: bool,
    saved_only: bool,
    query: Entity<EditableTextState>,
    _subscriptions: [Subscription; 4],
    terms_scroll: ScrollHandle,
    matches: Vec<usize>,
    term: Option<usize>,
}

impl Terminal {
    pub fn new(
        directory: PathBuf,
        dictionary: Dictionary,
        preferences: std::io::Result<DictionaryState>,
        writer: Arc<Writer>,
        cx: &mut Context<Self>,
    ) -> Self {
        let articles = cx.new(|cx| ArticlesPage::new(directory.clone(), cx));
        let articles_subscription = cx.observe(&articles, |terminal, _, cx| {
            if terminal.page == Page::Settings {
                cx.notify();
            }
        });
        let finance = cx.new(|_| FinancePage::new(directory.clone()));
        let finance_subscription = cx.observe(&finance, |_, _, cx| cx.notify());
        let charts = cx.new(|cx| MarketsPage::new(directory.clone(), cx));
        let market_subscription = cx.observe(&charts, |_, _, cx| cx.notify());
        charts.update(cx, |charts, cx| charts.preload(cx));
        let categories = dictionary.categories().into_iter().collect();
        let dictionary_read_error = preferences.is_err();
        let mut dictionary_state = preferences.unwrap_or_default();
        dictionary_state.restrict_to_catalog(&dictionary);
        let matches = dictionary.search("", dictionary_state.category.as_deref());
        let term = dictionary_state
            .selected
            .as_deref()
            .and_then(|id| dictionary.index_of(id))
            .filter(|index| matches.contains(index))
            .or_else(|| matches.first().copied());
        let path = directory.clone();
        let load = cx.background_spawn(async move { backup::load(&path) });
        cx.spawn(async move |this, cx| {
            let result = load.await;
            this.update(cx, |terminal, cx| terminal.finish_backup(result, cx))
                .ok();
        })
        .detach();
        let query = cx.new(|cx| EditableTextState::new(StringStorage::default(), cx));
        let search_subscription = cx.subscribe(&query, |this, _, _: &TextChanged, cx| {
            if !this.query.read(cx).as_str().is_empty() {
                this.dictionary_state.category = None;
            }
            this.filter(cx);
        });
        Self {
            page: Page::Portfolio,
            directory,
            backup: None,
            finance,
            articles,
            backup_error: None,
            busy: true,
            portfolio: None,
            dictionary,
            charts,
            categories,
            dictionary_state,
            dictionary_writer: writer,
            dictionary_read_error,
            saved_only: false,
            query,
            _subscriptions: [
                search_subscription,
                market_subscription,
                finance_subscription,
                articles_subscription,
            ],
            terms_scroll: ScrollHandle::new(),
            matches,
            term,
        }
    }

    fn finish_backup(&mut self, result: Result<Option<Backup>, String>, cx: &mut Context<Self>) {
        self.busy = false;
        match result {
            Ok(backup) => {
                self.portfolio = backup.as_ref().and_then(|backup| {
                    let data = &backup.user_data;
                    data.active_id
                        .clone()
                        .or_else(|| data.order.first().cloned())
                });
                let finance = backup
                    .as_ref()
                    .and_then(|backup| backup.user_data.personal_finance.clone());
                self.finance.update(cx, |view, cx| view.load(finance, cx));
                let articles = backup
                    .as_ref()
                    .map(|backup| backup.article_records().to_vec())
                    .unwrap_or_default();
                self.articles.update(cx, |view, cx| view.load(articles, cx));
                self.backup = backup;
                self.backup_error = None;
            }
            Err(error) => {
                self.backup_error = Some(error);
                self.finance.update(cx, |view, cx| view.load(None, cx));
                self.articles
                    .update(cx, |view, cx| view.load(Vec::new(), cx));
            }
        }
        cx.notify();
    }

    fn pick_backup(&mut self, cx: &mut Context<Self>) {
        if self.busy || self.backup.is_some() {
            return;
        }
        self.busy = true;
        self.backup_error = None;
        cx.notify();
        let choice = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: Some("Select a Budget Terminal Electron backup".into()),
        });
        let directory = self.directory.clone();
        let executor = cx.background_executor().clone();
        cx.spawn(async move |this, cx| {
            let result = match choice.await {
                Ok(Ok(Some(paths))) => match paths.into_iter().next() {
                    Some(path) => executor
                        .spawn(async move { backup::import(&directory, &path) })
                        .await
                        .map(Some),
                    None => Ok(None),
                },
                Ok(Ok(None)) => Ok(None),
                _ => Err(
                    "Could not open the file picker. Use the native import-backup command.".into(),
                ),
            };
            this.update(cx, |terminal, cx| terminal.finish_backup(result, cx))
                .ok();
        })
        .detach();
    }

    fn select_page(&mut self, page: Page, window: &mut Window, cx: &mut Context<Self>) {
        self.page = page;
        if page == Page::Dictionary {
            self.query.read(cx).focus_handle(cx).focus(window, cx);
        }
        cx.notify();
    }

    fn filter(&mut self, cx: &mut Context<Self>) {
        let query = self.query.read(cx).as_str();
        self.matches = self
            .dictionary
            .search(query, self.dictionary_state.category.as_deref());
        if self.saved_only {
            self.matches.retain(|&index| {
                self.dictionary_state
                    .saved
                    .contains(&self.dictionary.entries[index].entry_id)
            });
        }
        self.term = self.matches.first().copied();
        self.terms_scroll.set_offset(gpui::point(px(0.), px(0.)));
        cx.notify();
    }

    fn remember_term(&mut self, index: usize, cx: &mut Context<Self>) {
        self.term = Some(index);
        self.dictionary_state
            .visit(&self.dictionary.entries[index].entry_id);
        self.save_dictionary();
        cx.notify();
    }

    fn save_dictionary(&self) {
        if !self.dictionary_read_error {
            self.dictionary_writer.enqueue(&self.dictionary_state);
        }
    }

    fn portfolio_view(&self, cx: &mut Context<Self>) -> AnyElement {
        let Some(backup) = &self.backup else {
            return panel()
                .p_7()
                .gap_3()
                .child(heading("Portfolio"))
                .when(!self.busy, |panel| {
                    panel
                        .child(muted(
                            "Open Settings to import a backup exported from Budget Terminal.",
                        ))
                        .child(button("open-settings", "Open Settings", false).on_click(
                            cx.listener(|this, _, window, cx| {
                                this.select_page(Page::Settings, window, cx)
                            }),
                        ))
                })
                .into_any_element();
        };
        let data = &backup.user_data;
        let portfolios = data.order.iter().map(|id| {
            let portfolio = &data.portfolios[id];
            let selected = self.portfolio.as_ref() == Some(id);
            let key = id.clone();
            button(
                SharedString::from(id.clone()),
                portfolio.name.clone(),
                selected,
            )
            .on_click(cx.listener(move |this, _, _, cx| {
                this.portfolio = Some(key.clone());
                cx.notify();
            }))
        });
        let detail = self
            .portfolio
            .as_ref()
            .and_then(|id| data.portfolios.get(id))
            .map(|record| {
                let rows = record.tickers.iter().map(|ticker| {
                    let holding = record.holdings.get(ticker);
                    let (shares, average, weight) =
                        holding.map_or(("—", "—", "—"), |holding| {
                            (
                                holding.shares.as_str(),
                                holding.avg_price.as_str(),
                                if holding.include_in_weight {
                                    "Included"
                                } else {
                                    "Excluded"
                                },
                            )
                        });
                    let symbol = ticker.clone();
                    let name = ticker.clone();
                    let action = div().min_w_0().flex_1().child(
                        div()
                            .id(SharedString::from(format!("chart-{ticker}")))
                            .role(Role::Button)
                            .aria_label(format!("Chart {ticker}"))
                            .tab_stop(true)
                            .cursor_pointer()
                            .hover(|style| style.text_color(rgb(ACCENT)))
                            .focus(|style| style.text_color(rgb(ACCENT)))
                            .child(name)
                            .on_click(cx.listener(move |this, _, window, cx| {
                                this.charts
                                    .update(cx, |page, cx| page.open_symbol(&symbol, cx));
                                this.select_page(Page::Charts, window, cx);
                            })),
                    );
                    table_row(action, [shares, average, weight], false)
                });
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_h_0()
                    .gap_4()
                    .child(heading(record.name.clone()))
                    .child(muted("Holdings as recorded in the imported backup"))
                    .child(
                        div()
                            .flex()
                            .gap_3()
                            .child(metric("Brokerage cash", record.cash_balance.as_str()))
                            .child(metric("Margin debt", record.margin_debt.as_str()))
                            .child(metric("Option records", &record.options.len().to_string())),
                    )
                    .child(
                        panel()
                            .flex_1()
                            .min_h_0()
                            .overflow_hidden()
                            .child(table_row(
                                div().min_w_0().flex_1().child("Symbol"),
                                ["Shares", "Average cost", "Portfolio weight"],
                                true,
                            ))
                            .child(
                                div()
                                    .id(SharedString::from(format!("holdings-{}", record.id)))
                                    .flex_1()
                                    .overflow_y_scroll()
                                    .children(rows),
                            )
                            .when(record.tickers.is_empty(), |panel| {
                                panel.child(muted("No symbols in this portfolio.").p_4())
                            }),
                    )
            });
        div()
            .flex()
            .size_full()
            .gap_5()
            .child(
                panel()
                    .flex_none()
                    .w(px(204.))
                    .p_4()
                    .gap_2()
                    .child(label("Portfolios"))
                    .children(portfolios),
            )
            .child(
                detail
                    .map(IntoElement::into_any_element)
                    .unwrap_or_else(|| {
                        muted("The imported backup contains no portfolios.")
                            .p_4()
                            .into_any_element()
                    }),
            )
            .into_any_element()
    }

    fn open_dictionary_term(&mut self, index: usize, cx: &mut Context<Self>) {
        self.dictionary_state.category = None;
        self.saved_only = false;
        let term = self.dictionary.entries[index].term.clone();
        self.query.update(cx, |query, cx| query.emplace(&term, cx));
        self.remember_term(index, cx);
    }

    fn dictionary_view(&self, cx: &mut Context<Self>) -> AnyElement {
        let all = button(
            "all-categories",
            "All categories",
            self.dictionary_state.category.is_none() && !self.saved_only,
        )
        .on_click(cx.listener(|this, _, _, cx| {
            this.dictionary_state.category = None;
            this.saved_only = false;
            this.query.update(cx, |query, cx| query.emplace("", cx));
            this.filter(cx);
            this.save_dictionary();
        }));
        let categories = self.categories.iter().map(|category| {
            let value = category.clone();
            button(
                SharedString::from(category.clone()),
                category.clone(),
                self.dictionary_state.category.as_ref() == Some(category),
            )
            .on_click(cx.listener(move |this, _, _, cx| {
                this.dictionary_state.category = Some(value.clone());
                this.saved_only = false;
                this.query.update(cx, |query, cx| query.emplace("", cx));
                this.filter(cx);
                this.save_dictionary();
            }))
        });
        let terms = self.matches.iter().map(|&index| {
            let entry = &self.dictionary.entries[index];
            button(
                SharedString::from(entry.entry_id.clone()),
                entry.term.clone(),
                Some(index) == self.term,
            )
            .on_click(cx.listener(move |this, _, _, cx| {
                this.remember_term(index, cx);
            }))
        });
        let detail = self.term.map(|index| {
            let entry = &self.dictionary.entries[index];
            let recent = self
                .dictionary_state
                .recent
                .iter()
                .filter(|id| **id != entry.entry_id)
                .take(5);
            let related = entry.related_entry_ids.iter().filter_map(|id| {
                let index = self
                    .dictionary
                    .entries
                    .iter()
                    .position(|candidate| &candidate.entry_id == id)?;
                Some(
                    button(
                        SharedString::from(format!("related-{id}")),
                        self.dictionary.entries[index].term.clone(),
                        false,
                    )
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.open_dictionary_term(index, cx);
                    })),
                )
            });
            panel()
                .id(("entry", index))
                .flex_1()
                .min_w_0()
                .overflow_y_scroll()
                .p_6()
                .gap_5()
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap_2()
                        .child(label(entry.category.clone()))
                        .child(
                            div()
                                .flex()
                                .items_center()
                                .justify_between()
                                .gap_3()
                                .child(heading(entry.term.clone()))
                                .when(!self.dictionary_read_error, |view| {
                                    let saved =
                                        self.dictionary_state.saved.contains(&entry.entry_id);
                                    view.child(
                                        button(
                                            "save-term",
                                            if saved { "Unsave" } else { "Save term" },
                                            saved,
                                        )
                                        .on_click(
                                            cx.listener(move |this, _, _, cx| {
                                                let id =
                                                    this.dictionary.entries[index].entry_id.clone();
                                                if !this.dictionary_state.saved.remove(&id) {
                                                    this.dictionary_state.saved.insert(id);
                                                }
                                                this.dictionary_state.visit(
                                                    &this.dictionary.entries[index].entry_id,
                                                );
                                                if this.saved_only {
                                                    this.filter(cx);
                                                }
                                                this.save_dictionary();
                                                cx.notify();
                                            }),
                                        ),
                                    )
                                }),
                        )
                        .when(!entry.aliases.is_empty(), |detail| {
                            detail.child(muted(entry.aliases.join(" · ")))
                        })
                        .child(div().text_lg().child(entry.definition.clone())),
                )
                .child(section("Why it matters", entry.why_it_matters.clone()))
                .children(entry.sections.iter().enumerate().map(|(index, item)| {
                    section(item.title.clone(), item.body.clone()).when(
                        item.title == "Formula",
                        |view| {
                            let formula = item.body.clone();
                            view.child(
                                button(("copy-formula", index), "Copy formula", false)
                                    .self_start()
                                    .on_click(cx.listener(move |_, _, _, cx| {
                                        cx.write_to_clipboard(gpui::ClipboardItem::new_string(
                                            formula.clone(),
                                        ));
                                    })),
                            )
                        },
                    )
                }))
                .when(!entry.related_entry_ids.is_empty(), |detail| {
                    detail
                        .child(label("Related terms"))
                        .child(div().flex().flex_wrap().gap_2().children(related))
                })
                .when(recent.clone().next().is_some(), |detail| {
                    detail.child(label("Recently viewed")).child(
                        div()
                            .flex()
                            .flex_wrap()
                            .gap_2()
                            .children(recent.filter_map(|id| {
                                let index = self.dictionary.index_of(id)?;
                                Some(
                                    button(
                                        ("recent-term", index),
                                        self.dictionary.entries[index].term.clone(),
                                        false,
                                    )
                                    .on_click(cx.listener(
                                        move |this, _, _, cx| {
                                            this.open_dictionary_term(index, cx);
                                        },
                                    )),
                                )
                            })),
                    )
                })
                .into_any_element()
        });
        div()
            .flex()
            .flex_col()
            .size_full()
            .gap_4()
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_5()
                    .child(heading("Dictionary"))
                    .child(
                        text_input("dictionary-search")
                            .state(self.query.downgrade())
                            .placeholder("Search terms, aliases and definitions")
                            .placeholder_color(rgb(MUTED))
                            .caret_color(gpui::rgb_to_hsla(rgb(TEXT)))
                            .flex_1()
                            .min_w_0()
                            .min_h_auto()
                            .max_h_auto()
                            .whitespace_nowrap()
                            .px_3()
                            .py_2()
                            .bg(rgb(SURFACE))
                            .border_1()
                            .border_color(rgb(STRONG))
                            .focus(|style| style.border_color(rgb(ACCENT))),
                    )
                    .child(muted(format!("{} terms", self.matches.len())))
                    .child(
                        button(
                            "saved-terms",
                            format!("Saved ({})", self.dictionary_state.saved.len()),
                            self.saved_only,
                        )
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.saved_only = !this.saved_only;
                            this.dictionary_state.category = None;
                            this.query.update(cx, |query, cx| query.emplace("", cx));
                            this.filter(cx);
                        })),
                    ),
            )
            .child(
                div()
                    .flex()
                    .min_h_0()
                    .flex_1()
                    .gap_4()
                    .child(
                        panel()
                            .w(px(222.))
                            .flex_none()
                            .overflow_hidden()
                            .child(label("Categories").p_3())
                            .child(
                                div()
                                    .id("categories")
                                    .max_h(px(172.))
                                    .overflow_y_scroll()
                                    .px_2()
                                    .child(all)
                                    .children(categories),
                            )
                            .child(label("Terms").p_3())
                            .child(
                                div()
                                    .id("terms")
                                    .track_scroll(&self.terms_scroll)
                                    .flex_1()
                                    .overflow_y_scroll()
                                    .px_2()
                                    .pb_2()
                                    .children(terms),
                            ),
                    )
                    .child(detail.unwrap_or_else(|| {
                        panel()
                            .flex_1()
                            .p_6()
                            .child(muted("No matching terms."))
                            .into_any_element()
                    })),
            )
            .into_any_element()
    }

    fn settings_view(&self, cx: &mut Context<Self>) -> AnyElement {
        div().id("settings").flex().flex_col().gap_5().size_full().overflow_y_scroll()
            .child(heading("Settings"))
            .child(panel().p_6().gap_4()
                .child(label("Electron backup"))
                .when(self.busy, |panel| panel.child(muted("Reading the local archive…")))
                .when_some(self.backup_error.clone(), |panel, error| panel
                    .child(div().text_color(rgb(WARN)).child(error)))
                .when_some(self.backup.as_ref(), |panel, backup| {
                    panel.child(muted(format!("Backup exported {}", backup.exported_at)))
                        .child(div().flex().flex_wrap().gap_3().children(
                            backup.counts().into_iter().map(|(count, description)| metric(description, &count.to_string()))
                        ))
                })
                .when(!self.busy && self.backup.is_none(), |panel| panel
                    .child(muted("Export your backup from Electron Settings, then select the JSON file here."))
                    .child(button("import-backup", "Import backup", false)
                        .on_click(cx.listener(|this, _, _, cx| this.pick_backup(cx))))))
            .child(panel().p_6().gap_2()
                .child(label("Startup"))
                .child(muted("Dictionary content is bundled. Portfolio and Settings read the local backup at launch.")))
            .when_some(self.finance.read(cx).error(), |view, error| view.child(
                panel().p_4().child(div().text_color(rgb(WARN)).child(error))
            ))
            .when(self.dictionary_read_error || self.dictionary_writer.failed(), |view| view.child(
                panel().p_4().child(div().text_color(rgb(WARN)).child("Could not read or save the local Dictionary preferences."))
            ))
            .when_some(self.articles.read(cx).diagnostic().map(str::to_owned), |view, error| view.child(
                panel().p_4().child(div().text_color(rgb(WARN)).child(error))
            ))
            .child(self.charts.read(cx).diagnostics())
            .into_any_element()
    }
}

impl Render for Terminal {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let active = self.page;
        let wide = window.viewport_size().width >= px(900.);
        div()
            .size_full()
            .flex()
            .flex_col()
            .overflow_hidden()
            .bg(rgb(BG))
            .text_color(rgb(TEXT))
            .font_family(".SystemUIFont")
            .text_sm()
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_4()
                    .px_5()
                    .py_3()
                    .border_b_1()
                    .border_color(rgb(BORDER))
                    .bg(rgb(SURFACE))
                    .child(
                        div()
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_base()
                            .child("Budget Terminal"),
                    )
                    .child(
                        div()
                            .flex()
                            .gap_2()
                            .children(Page::ALL.into_iter().map(|page| {
                                button(page.label(), page.label(), active == page).on_click(
                                    cx.listener(move |this, _, window, cx| {
                                        this.select_page(page, window, cx)
                                    }),
                                )
                            })),
                    )
                    .when(wide, |header| {
                        header.child(muted("Native preview").ml_auto())
                    }),
            )
            .child(div().flex_1().min_h_0().p_5().child(match active {
                Page::Portfolio => self.portfolio_view(cx),
                Page::Finance => self.finance.clone().into_any_element(),
                Page::Charts => self.charts.clone().into_any_element(),
                Page::Dictionary => self.dictionary_view(cx),
                Page::Articles => self.articles.clone().into_any_element(),
                Page::Settings => self.settings_view(cx),
            }))
    }
}

pub(crate) fn panel() -> Div {
    div()
        .flex()
        .flex_col()
        .bg(rgb(SURFACE))
        .border_1()
        .border_color(rgb(BORDER))
        .rounded_md()
}

pub(crate) fn heading(text: impl Into<SharedString>) -> Div {
    div()
        .text_2xl()
        .font_weight(FontWeight::SEMIBOLD)
        .child(text.into())
}

pub(crate) fn label(text: impl Into<SharedString>) -> Div {
    div().font_weight(FontWeight::SEMIBOLD).child(text.into())
}

pub(crate) fn muted(text: impl Into<SharedString>) -> Div {
    div().text_color(rgb(MUTED)).child(text.into())
}

pub(crate) fn button(
    id: impl Into<gpui::ElementId>,
    text: impl Into<SharedString>,
    selected: bool,
) -> Stateful<Div> {
    div()
        .id(id)
        .role(Role::Button)
        .tab_stop(true)
        .border_1()
        .border_color(rgb(BORDER))
        .px_3()
        .py_2()
        .rounded_sm()
        .cursor_pointer()
        .focus(|style| style.border_color(rgb(ACCENT)))
        .when(selected, |style| style.bg(rgb(ACCENT_DIM)))
        .when(!selected, |style| {
            style.bg(rgb(RAISED)).hover(|style| style.bg(rgb(HOVER)))
        })
        .child(text.into())
}

fn metric(name: &str, value: &str) -> Div {
    div()
        .flex_1()
        .min_w_0()
        .flex()
        .flex_col()
        .gap_1()
        .p_3()
        .bg(rgb(RAISED))
        .rounded_sm()
        .child(muted(name.to_owned()))
        .child(
            div()
                .text_lg()
                .font_weight(FontWeight::SEMIBOLD)
                .child(value.to_owned()),
        )
}

fn table_row(first: Div, columns: [&str; 3], header: bool) -> Div {
    div()
        .flex()
        .px_4()
        .py_2()
        .gap_2()
        .border_b_1()
        .border_color(rgb(BORDER))
        .when(header, |row| row.bg(rgb(RAISED)).text_color(rgb(MUTED)))
        .child(first)
        .children(
            columns
                .into_iter()
                .map(|text| div().min_w_0().flex_1().child(text.to_owned())),
        )
}

fn section(title: impl Into<SharedString>, body: impl Into<SharedString>) -> Div {
    div()
        .flex()
        .flex_col()
        .gap_2()
        .border_t_1()
        .border_color(rgb(BORDER))
        .pt_4()
        .child(label(title))
        .child(div().text_color(rgb(TEXT)).child(body.into()))
}
