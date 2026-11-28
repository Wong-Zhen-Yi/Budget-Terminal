use crate::{
    chart::Chart,
    ui::{ACCENT, BORDER, MUTED, SURFACE, TEXT, WARN, button, muted, panel},
};
use budget_terminal_gpui::market::{self, LoadedSeries, Market, Priority, Range, Series};
use gpui::{Context, Entity, Render, Subscription, Window, div, prelude::*, rgb};
use gpui_ce_elements::editable_text::{EditableTextState, StringStorage, text_input};
use std::{path::PathBuf, sync::Arc};

#[derive(Clone, Eq, PartialEq)]
struct Selection {
    symbol: String,
    range: Range,
}

struct Pending {
    selection: Selection,
    priority: Priority,
    force: bool,
}

pub struct MarketsPage {
    market: Arc<Market>,
    directory: PathBuf,
    chart: Entity<Chart>,
    symbol_input: Entity<EditableTextState>,
    selection: Selection,
    pending: Option<Pending>,
    running: bool,
    series: Option<Series>,
    error: Option<market::MarketError>,
    cache_error: Option<market::MarketError>,
    drawing_error: Option<String>,
    _drawing_subscription: Subscription,
}

impl MarketsPage {
    pub fn new(directory: PathBuf, cx: &mut Context<Self>) -> Self {
        let chart = cx.new(Chart::new);
        let symbol = "SPY";
        let drawing_subscription = cx.observe(&chart, |this, chart, cx| {
            let error = chart.read(cx).drawing_error();
            if this.drawing_error.as_deref() != error {
                this.drawing_error = error.map(str::to_owned);
                cx.notify();
            }
        });
        chart.update(cx, |chart, cx| {
            chart.set_drawing_context(symbol, &directory, cx)
        });
        let symbol_input = cx.new(|cx| {
            let mut input = EditableTextState::new(StringStorage::default(), cx);
            input.emplace(symbol, cx);
            input
        });
        Self {
            market: Arc::new(Market::new(directory.clone())),
            directory,
            chart,
            symbol_input,
            selection: Selection {
                symbol: symbol.into(),
                range: Range::Year,
            },
            pending: None,
            running: false,
            series: None,
            error: None,
            cache_error: None,
            drawing_error: None,
            _drawing_subscription: drawing_subscription,
        }
    }

    pub fn preload(&mut self, cx: &mut Context<Self>) {
        self.request(self.selection.clone(), Priority::Startup, false, cx);
    }

    fn submit(&mut self, cx: &mut Context<Self>) {
        let text = self.symbol_input.read(cx).as_str().to_owned();
        self.open_symbol(&text, cx);
    }

    pub fn open_symbol(&mut self, text: &str, cx: &mut Context<Self>) {
        match market::normalize_symbol(text) {
            Ok(symbol) => {
                self.symbol_input
                    .update(cx, |input, cx| input.emplace(&symbol, cx));
                self.request(
                    Selection {
                        symbol,
                        range: self.selection.range,
                    },
                    Priority::Interactive,
                    false,
                    cx,
                );
            }
            Err(error) => {
                self.error = Some(error);
                cx.notify();
            }
        }
    }

    fn request(
        &mut self,
        selection: Selection,
        priority: Priority,
        force: bool,
        cx: &mut Context<Self>,
    ) {
        if self.selection != selection {
            self.selection = selection.clone();
            self.series = None;
            self.chart.update(cx, |chart, cx| {
                chart.set_drawing_context(&selection.symbol, &self.directory, cx);
                chart.set_series(Arc::from([]), cx);
            });
        }
        if self.series.is_none() {
            self.show_cached(selection.clone(), cx);
        }
        self.pending = Some(Pending {
            selection,
            priority,
            force,
        });
        self.error = None;
        self.cache_error = None;
        self.run_pending(cx);
        cx.notify();
    }

    fn run_pending(&mut self, cx: &mut Context<Self>) {
        if self.running {
            return;
        }
        let Some(Pending {
            selection,
            priority,
            force,
        }) = self.pending.take()
        else {
            return;
        };
        self.running = true;
        let market = Arc::clone(&self.market);
        let fetch_selection = selection.clone();
        let fetch = cx.background_spawn(async move {
            market.load(
                &fetch_selection.symbol,
                fetch_selection.range,
                priority,
                force,
            )
        });
        cx.spawn(async move |this, cx| {
            let loaded = fetch.await;
            this.update(cx, |this, cx| {
                this.running = false;
                if this.selection == selection {
                    this.finish(loaded, cx);
                }
                this.run_pending(cx);
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn show_cached(&self, selection: Selection, cx: &mut Context<Self>) {
        let market = Arc::clone(&self.market);
        let cached_selection = selection.clone();
        let cache = cx.background_spawn(async move {
            market.cached(&cached_selection.symbol, cached_selection.range)
        });
        cx.spawn(async move |this, cx| {
            if let Ok(Some(series)) = cache.await {
                this.update(cx, |this, cx| {
                    if this.selection == selection && this.series.is_none() {
                        this.show_series(series, cx);
                    }
                })
                .ok();
            }
        })
        .detach();
    }

    fn show_series(&mut self, series: Series, cx: &mut Context<Self>) {
        let bars = Arc::clone(&series.bars);
        self.chart
            .update(cx, |chart, cx| chart.set_series(bars, cx));
        self.series = Some(series);
        cx.notify();
    }

    fn finish(&mut self, loaded: LoadedSeries, cx: &mut Context<Self>) {
        self.error = loaded.provider_error;
        self.cache_error = loaded.cache_error;
        if let Some(series) = loaded.series {
            self.show_series(series, cx);
        }
    }

    pub fn diagnostics(&self) -> gpui::Div {
        panel()
            .p_6()
            .gap_2()
            .child(format!(
                "Charts · {} {}",
                self.selection.symbol,
                self.selection.range.label()
            ))
            .when(self.running, |view| {
                view.child(muted("Preparing price history."))
            })
            .when_some(self.series.as_ref(), |view, series| {
                view.child(muted(format!(
                    "{} observations from Yahoo · {} min old{}",
                    series.bars.len(),
                    series.age_minutes(),
                    if self.error.is_some() {
                        " · Using saved prices"
                    } else {
                        ""
                    },
                )))
            })
            .when(
                !self.running && self.series.is_none() && self.error.is_none(),
                |view| view.child(muted("No price history is stored for this selection.")),
            )
            .when_some(self.drawing_error.clone(), |view, error| {
                view.child(div().text_color(rgb(WARN)).child(error))
            })
            .children(
                [self.error, self.cache_error]
                    .into_iter()
                    .flatten()
                    .map(|error| div().text_color(rgb(WARN)).child(error.to_string())),
            )
    }
}

impl Render for MarketsPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .flex()
            .flex_col()
            .size_full()
            .gap_3()
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_2()
                    .child(
                        text_input("market-symbol")
                            .state(self.symbol_input.downgrade())
                            .placeholder("Ticker")
                            .caret_color(gpui::rgb_to_hsla(rgb(TEXT)))
                            .w(gpui::px(110.))
                            .min_h_auto()
                            .max_h_auto()
                            .whitespace_nowrap()
                            .px_3()
                            .py_2()
                            .bg(rgb(SURFACE))
                            .border_1()
                            .border_color(rgb(
                                if self.error == Some(market::MarketError::InvalidSymbol) {
                                    WARN
                                } else {
                                    BORDER
                                },
                            ))
                            .focus(|style| style.border_color(rgb(ACCENT)))
                            .on_key_down(cx.listener(|this, event: &gpui::KeyDownEvent, _, cx| {
                                if event.keystroke.key == "enter" {
                                    this.submit(cx);
                                }
                            })),
                    )
                    .child(
                        button("load-symbol", "Load", false)
                            .on_click(cx.listener(|this, _, _, cx| this.submit(cx))),
                    )
                    .children(Range::ALL.into_iter().map(|range| {
                        button(range.label(), range.label(), self.selection.range == range)
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.request(
                                    Selection {
                                        symbol: this.selection.symbol.clone(),
                                        range,
                                    },
                                    Priority::Interactive,
                                    false,
                                    cx,
                                );
                            }))
                    }))
                    .child(
                        button("refresh-market", "Refresh", false).on_click(cx.listener(
                            |this, _, _, cx| {
                                if !this.running {
                                    this.request(
                                        this.selection.clone(),
                                        Priority::Interactive,
                                        true,
                                        cx,
                                    );
                                }
                            },
                        )),
                    )
                    .child(div().ml_auto().text_color(rgb(MUTED)).child(format!(
                            "{}  ·  {}",
                            self.selection.symbol,
                            self.series
                                .as_ref()
                                .and_then(|series| series.currency.as_deref())
                                .unwrap_or("Yahoo"),
                        ))),
            )
            .child(div().flex_1().min_h_0().child(self.chart.clone()))
    }
}
