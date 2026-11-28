#[path = "chart_drawings.rs"]
mod drawings;
#[path = "chart_model.rs"]
mod model;
#[path = "chart_paint.rs"]
mod paint;

use crate::ui::{ACCENT_DIM, BORDER, HOVER, MUTED, RAISED, STRONG, SURFACE, TEXT};
use budget_terminal_gpui::market::Candle;
use drawings::{Anchor, Drawing, DrawingFile, MAX_DRAWINGS, Store};
use gpui::{
    Bounds, Context, CursorStyle, Div, FocusHandle, KeyDownEvent, MouseButton, MouseDownEvent,
    MouseMoveEvent, PinchEvent, Pixels, Point, Role, ScrollWheelEvent, Stateful, Task, Window,
    canvas, div, prelude::*, px, rgb,
};
use model::{Indicators, MOVING_AVERAGE_PERIOD, Viewport, timestamp_label};
use paint::{Frame, Scene, compact_value, compact_volume};
use std::{cell::Cell, path::Path, rc::Rc, sync::Arc, time::Duration};

const REPLAY_SPEEDS: [(&str, usize, u64); 4] = [
    ("1×", 1, 180),
    ("2×", 2, 120),
    ("5×", 5, 80),
    ("10×", 10, 50),
];

#[derive(Clone, Copy, Default)]
enum Replay {
    #[default]
    Inactive,
    ChoosingStart,
    Active {
        visible: usize,
    },
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Candles,
    Line,
    Area,
}

impl Mode {
    const ALL: [Self; 3] = [Self::Candles, Self::Line, Self::Area];

    fn label(self) -> &'static str {
        match self {
            Self::Candles => "Candles",
            Self::Line => "Line",
            Self::Area => "Area",
        }
    }
}

#[derive(Clone, Copy)]
struct VisiblePanels {
    volume: bool,
    average: bool,
    rsi: bool,
}

#[derive(Clone, Copy)]
struct Drag {
    viewport: Viewport,
    x: Pixels,
}

#[derive(Clone, Copy, Default)]
enum DrawingTool {
    #[default]
    Pointer,
    Horizontal,
    Trend(Option<Anchor>),
}

struct DrawingState {
    store: Store,
    file: Option<DrawingFile>,
    generation: u64,
    loaded: bool,
    error: Option<&'static str>,
    shapes: Arc<[Drawing]>,
    selected: Option<usize>,
    tool: DrawingTool,
}

impl DrawingState {
    fn new() -> Self {
        Self {
            store: Store::start(),
            file: None,
            generation: 0,
            loaded: false,
            error: None,
            shapes: Arc::from([]),
            selected: None,
            tool: DrawingTool::Pointer,
        }
    }

    fn editable(&self) -> bool {
        self.loaded && self.error.is_none()
    }
}

pub struct Chart {
    bars: Arc<[Candle]>,
    indicators: Arc<Indicators>,
    viewport: Viewport,
    mode: Mode,
    panels: VisiblePanels,
    show_clock: bool,
    pointer: Option<Point<Pixels>>,
    drag: Option<Drag>,
    replay: Replay,
    replay_clock: Option<Task<()>>,
    replay_speed: usize,
    scene: Rc<Cell<Option<Scene>>>,
    drawing: DrawingState,
    focus: FocusHandle,
}

impl Chart {
    pub fn new(cx: &mut Context<Self>) -> Self {
        Self {
            bars: Arc::from([]),
            indicators: Arc::new(Indicators::from_candles(&[])),
            viewport: Viewport::default(),
            mode: Mode::Candles,
            panels: VisiblePanels {
                volume: true,
                average: false,
                rsi: false,
            },
            show_clock: false,
            pointer: None,
            drag: None,
            replay: Replay::Inactive,
            replay_clock: None,
            replay_speed: 2,
            scene: Rc::new(Cell::new(None)),
            drawing: DrawingState::new(),
            focus: cx.focus_handle(),
        }
    }

    pub fn set_drawing_context(&mut self, symbol: &str, directory: &Path, cx: &mut Context<Self>) {
        let file = DrawingFile::for_symbol(directory, symbol).ok();
        if self.drawing.file == file {
            return;
        }
        let state = &mut self.drawing;
        state.file = file.clone();
        state.generation += 1;
        let generation = state.generation;
        state.loaded = false;
        state.error = None;
        state.shapes = Arc::from([]);
        state.selected = None;
        state.tool = DrawingTool::Pointer;
        let Some(file) = file else {
            state.error = Some("The chart drawing symbol could not be read.");
            cx.notify();
            return;
        };

        let response = state.store.load(file);
        let loaded = cx.background_spawn(async move { response.recv().ok() });
        cx.spawn(async move |chart, cx| {
            let result = loaded.await;
            chart
                .update(cx, |chart, cx| {
                    let state = &mut chart.drawing;
                    if state.generation != generation {
                        return;
                    }
                    match result {
                        Some(Ok(drawings)) => {
                            state.shapes = drawings;
                            state.loaded = true;
                        }
                        _ => state.error = Some("Chart drawings could not be opened."),
                    }
                    cx.notify();
                })
                .ok();
        })
        .detach();
        cx.notify();
    }

    pub fn drawing_error(&self) -> Option<&str> {
        self.drawing.error
    }

    fn replace_drawings(&mut self, next: Vec<Drawing>, cx: &mut Context<Self>) {
        let state = &mut self.drawing;
        let Some(file) = state.file.clone().filter(|_| state.editable()) else {
            return;
        };
        let next: Arc<[Drawing]> = next.into();
        let expected = std::mem::replace(&mut state.shapes, next.clone());
        let generation = state.generation;
        let response = state.store.replace(file, expected, next);
        let saved = cx.background_spawn(async move { matches!(response.recv(), Ok(Ok(()))) });
        cx.spawn(async move |chart, cx| {
            if !saved.await {
                chart
                    .update(cx, |chart, cx| {
                        if chart.drawing.generation == generation {
                            chart.drawing.error = Some("Chart drawing changes could not be saved.");
                            chart.drawing.tool = DrawingTool::Pointer;
                            cx.notify();
                        }
                    })
                    .ok();
            }
        })
        .detach();
        cx.notify();
    }

    fn add_drawing(&mut self, drawing: Drawing, cx: &mut Context<Self>) {
        if !self.drawing.editable() || self.drawing.shapes.len() >= MAX_DRAWINGS {
            return;
        }
        let mut next = self.drawing.shapes.to_vec();
        self.drawing.selected = Some(next.len());
        self.drawing.tool = DrawingTool::Pointer;
        next.push(drawing);
        self.replace_drawings(next, cx);
    }

    fn remove_selected(&mut self, cx: &mut Context<Self>) {
        if !self.drawing.editable() || !matches!(self.replay, Replay::Inactive) {
            return;
        }
        if let Some(index) = self.drawing.selected.take() {
            let mut next = self.drawing.shapes.to_vec();
            next.remove(index);
            self.replace_drawings(next, cx);
        }
    }

    fn plot_bounds(&self) -> Option<Bounds<Pixels>> {
        self.scene.get().map(Scene::plot)
    }

    /// Series must be chronological, with finite OHLC values and optional nonnegative volume.
    pub fn set_series(&mut self, bars: Arc<[Candle]>, cx: &mut Context<Self>) {
        if !matches!(self.replay, Replay::Inactive) && *self.bars != *bars {
            self.exit_replay();
        }
        if matches!(self.replay, Replay::Inactive) {
            self.viewport = self.viewport.updated(&self.bars, &bars);
        }
        self.show_clock = bars.windows(2).take(32).any(|pair| {
            pair[0].timestamp.div_euclid(86_400) == pair[1].timestamp.div_euclid(86_400)
        });
        self.indicators = Arc::new(Indicators::from_candles(&bars));
        if *self.bars != *bars {
            self.drawing.tool = DrawingTool::Pointer;
            self.drawing.selected = None;
        }
        self.bars = bars;
        self.scene.set(None);
        self.reset_pointer();
        cx.notify();
    }

    fn reset_pointer(&mut self) {
        self.pointer = None;
        self.drag = None;
    }

    fn available_bars(&self) -> usize {
        match self.replay {
            Replay::Active { visible } => visible,
            _ => self.bars.len(),
        }
    }

    fn exit_replay(&mut self) {
        self.replay_clock = None;
        if matches!(self.replay, Replay::Active { .. }) {
            self.viewport = Viewport::latest(self.bars.len());
        }
        self.replay = Replay::Inactive;
        self.reset_pointer();
    }

    fn toggle_replay(&mut self, cx: &mut Context<Self>) {
        if self.bars.is_empty() {
            return;
        }
        if matches!(self.replay, Replay::Inactive) {
            self.drawing.tool = DrawingTool::Pointer;
            self.drawing.selected = None;
            self.replay = Replay::ChoosingStart;
        } else {
            self.exit_replay();
        }
        cx.notify();
    }

    fn advance_replay(&mut self, step: usize, cx: &mut Context<Self>) -> bool {
        if let Replay::Active { visible } = &mut self.replay {
            let previous = *visible;
            *visible = previous.saturating_add(step).min(self.bars.len());
            if self.viewport.range().end == previous {
                self.viewport = self.viewport.follow(*visible);
            }
            cx.notify();
            *visible < self.bars.len()
        } else {
            false
        }
    }

    fn toggle_playback(&mut self, cx: &mut Context<Self>) {
        if self.replay_clock.take().is_some() || self.available_bars() == self.bars.len() {
            cx.notify();
            return;
        }
        let (_, step, delay) = REPLAY_SPEEDS[self.replay_speed];
        self.replay_clock = Some(cx.spawn(async move |chart, cx| {
            loop {
                cx.background_executor()
                    .timer(Duration::from_millis(delay))
                    .await;
                let advanced = chart.update(cx, |chart, cx| {
                    let more = chart.advance_replay(step, cx);
                    if !more {
                        chart.replay_clock = None;
                    }
                    more
                });
                if !advanced.unwrap_or(false) {
                    break;
                }
            }
        }));
        cx.notify();
    }

    fn key_down(&mut self, event: &KeyDownEvent, _: &mut Window, cx: &mut Context<Self>) {
        let key = event.keystroke.key.as_str();
        if key == "escape" {
            if !matches!(self.replay, Replay::Inactive) {
                self.exit_replay();
            } else if self.drawing.selected.is_some()
                || !matches!(self.drawing.tool, DrawingTool::Pointer)
            {
                self.drawing.selected = None;
                self.drawing.tool = DrawingTool::Pointer;
            } else {
                return;
            }
            cx.stop_propagation();
            cx.notify();
            return;
        }
        if matches!(key, "delete" | "backspace") && self.drawing.selected.is_some() {
            self.remove_selected(cx);
            cx.stop_propagation();
            return;
        }
        let total = self.available_bars();
        self.viewport = match event.keystroke.key.as_str() {
            "left" => self.viewport.pan(-1., total),
            "right" => self.viewport.pan(1., total),
            "+" | "=" => self.viewport.zoom(0.82, 0.5, total),
            "-" => self.viewport.zoom(1.22, 0.5, total),
            "end" => Viewport::latest(total),
            _ => return,
        };
        self.reset_pointer();
        cx.stop_propagation();
        cx.notify();
    }

    fn inspected_candle(&self) -> Option<&Candle> {
        let range = self.viewport.range();
        if let Some((plot, pointer)) = self.plot_bounds().zip(self.pointer)
            && plot.contains(&pointer)
            && !range.is_empty()
        {
            return self
                .bars
                .get(range.start + pointer_bar(plot, pointer.x, range.len()));
        }
        self.bars.get(range.end.checked_sub(1)?)
    }

    fn drawing_controls(&self, cx: &mut Context<Self>) -> Div {
        let editable = !self.bars.is_empty()
            && self.drawing.editable()
            && matches!(self.replay, Replay::Inactive);
        let can_add = editable && self.drawing.shapes.len() < MAX_DRAWINGS;
        let can_delete = editable && self.drawing.selected.is_some();
        let button = |id: &'static str, label: &'static str, active, enabled: bool| {
            control(id, label, active)
                .aria_disabled(!enabled)
                .when(!enabled, |button| button.opacity(0.5))
        };
        div()
            .ml_2()
            .flex()
            .gap_1()
            .items_center()
            .child(
                button(
                    "horizontal",
                    "Level",
                    matches!(self.drawing.tool, DrawingTool::Horizontal),
                    can_add,
                )
                .on_click(cx.listener(move |chart, _, window, cx| {
                    if can_add {
                        chart.drawing.tool = match chart.drawing.tool {
                            DrawingTool::Horizontal => DrawingTool::Pointer,
                            _ => DrawingTool::Horizontal,
                        };
                        chart.drawing.selected = None;
                        chart.focus.focus(window, cx);
                        cx.notify();
                    }
                })),
            )
            .child(
                button(
                    "trend",
                    "Trend line",
                    matches!(self.drawing.tool, DrawingTool::Trend(_)),
                    can_add,
                )
                .on_click(cx.listener(move |chart, _, window, cx| {
                    if can_add {
                        chart.drawing.tool = match chart.drawing.tool {
                            DrawingTool::Trend(_) => DrawingTool::Pointer,
                            _ => DrawingTool::Trend(None),
                        };
                        chart.drawing.selected = None;
                        chart.focus.focus(window, cx);
                        cx.notify();
                    }
                })),
            )
            .child(
                button("remove-drawing", "Remove selected", false, can_delete)
                    .on_click(cx.listener(|chart, _, _, cx| chart.remove_selected(cx))),
            )
    }

    fn toolbar(&self, cx: &mut Context<Self>) -> Div {
        div()
            .flex()
            .flex_wrap()
            .items_center()
            .gap_1()
            .child(
                div()
                    .flex()
                    .gap_1()
                    .children(Mode::ALL.into_iter().map(|mode| {
                        control(mode.label(), mode.label(), self.mode == mode).on_click(
                            cx.listener(move |chart, _, _, cx| {
                                chart.mode = mode;
                                cx.notify();
                            }),
                        )
                    })),
            )
            .child(
                div()
                    .ml_2()
                    .flex()
                    .gap_1()
                    .child(
                        control("volume", "Volume", self.panels.volume).on_click(cx.listener(
                            |chart, _, _, cx| {
                                chart.panels.volume = !chart.panels.volume;
                                chart.reset_pointer();
                                cx.notify();
                            },
                        )),
                    )
                    .child(
                        control(
                            "average",
                            format!("SMA{MOVING_AVERAGE_PERIOD}"),
                            self.panels.average,
                        )
                        .on_click(cx.listener(|chart, _, _, cx| {
                            chart.panels.average = !chart.panels.average;
                            cx.notify();
                        })),
                    )
                    .child(
                        control("rsi", "RSI14", self.panels.rsi).on_click(cx.listener(
                            |chart, _, _, cx| {
                                chart.panels.rsi = !chart.panels.rsi;
                                chart.reset_pointer();
                                cx.notify();
                            },
                        )),
                    ),
            )
            .child(self.drawing_controls(cx))
            .child(
                div()
                    .ml_auto()
                    .flex()
                    .gap_1()
                    .when(!self.bars.is_empty(), |row| {
                        row.child(
                            control(
                                "replay",
                                if matches!(self.replay, Replay::Inactive) {
                                    "Replay"
                                } else {
                                    "Exit replay"
                                },
                                !matches!(self.replay, Replay::Inactive),
                            )
                            .on_click(cx.listener(
                                |chart, _, window, cx| {
                                    chart.toggle_replay(cx);
                                    chart.focus.focus(window, cx);
                                },
                            )),
                        )
                    })
                    .child(control("latest", "Reset view", false).on_click(cx.listener(
                        |chart, _, _, cx| {
                            chart.viewport = Viewport::latest(chart.available_bars());
                            chart.reset_pointer();
                            cx.notify();
                        },
                    ))),
            )
    }

    fn start_drag(&mut self, event: &MouseDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let Some(scene) = self
            .scene
            .get()
            .filter(|scene| scene.plot().contains(&event.position))
        else {
            return;
        };
        let plot = scene.plot();
        let range = self.viewport.range();
        self.focus.focus(window, cx);
        if matches!(self.replay, Replay::ChoosingStart) {
            let visible = range.start + pointer_bar(plot, event.position.x, range.len()) + 1;
            self.replay = Replay::Active { visible };
            self.viewport = self.viewport.follow(visible);
            self.reset_pointer();
        } else if matches!(self.replay, Replay::Inactive)
            && self.handle_drawing_click(scene, event.position, cx)
        {
            self.drag = None;
            self.pointer = Some(event.position);
        } else {
            self.drag = Some(Drag {
                viewport: self.viewport,
                x: event.position.x,
            });
            self.pointer = Some(event.position);
        }
        cx.notify();
    }

    fn handle_drawing_click(
        &mut self,
        scene: Scene,
        pointer: Point<Pixels>,
        cx: &mut Context<Self>,
    ) -> bool {
        let view = self.viewport.range();
        if matches!(self.drawing.tool, DrawingTool::Pointer) {
            self.drawing.selected =
                scene.hit_test(&self.bars, &view, pointer, &self.drawing.shapes);
            return self.drawing.selected.is_some();
        }
        let Some(anchor) = scene.anchor(&self.bars[view], pointer) else {
            return true;
        };
        match self.drawing.tool {
            DrawingTool::Horizontal => self.add_drawing(
                Drawing::Horizontal {
                    price: anchor.price,
                },
                cx,
            ),
            DrawingTool::Trend(None) => self.drawing.tool = DrawingTool::Trend(Some(anchor)),
            DrawingTool::Trend(Some(start)) if start != anchor => {
                self.add_drawing(Drawing::Trend { start, end: anchor }, cx);
            }
            _ => {}
        }
        true
    }

    fn move_pointer(&mut self, event: &MouseMoveEvent, _: &mut Window, cx: &mut Context<Self>) {
        let Some(plot) = self.plot_bounds() else {
            return;
        };
        if let Some(drag) = self.drag
            && event.dragging()
        {
            let bars_per_pixel = drag.viewport.range().len() as f32 / f32::from(plot.size.width);
            let offset = f32::from(drag.x - event.position.x) * bars_per_pixel;
            self.viewport = drag.viewport.pan(offset, self.available_bars());
        } else {
            self.drag = None;
        }
        self.pointer = plot.contains(&event.position).then_some(event.position);
        cx.notify();
    }

    fn scroll(&mut self, event: &ScrollWheelEvent, _: &mut Window, cx: &mut Context<Self>) {
        let Some(plot) = self
            .plot_bounds()
            .filter(|plot| plot.contains(&event.position))
        else {
            return;
        };
        let delta = event.delta.pixel_delta(px(24.));
        let (dx, dy) = (f32::from(delta.x), f32::from(delta.y));
        if dx.abs() > dy.abs() || event.shift {
            let step = if dx.abs() > dy.abs() { dx } else { dy };
            self.viewport = self.viewport.pan(-step / 8., self.available_bars());
        } else if dy.abs() > f32::EPSILON {
            let anchor = cursor_fraction(plot, event.position.x);
            let factor = (-dy * 0.008).clamp(-0.6, 0.6).exp();
            self.viewport = self.viewport.zoom(factor, anchor, self.available_bars());
        }
        self.pointer = Some(event.position);
        cx.stop_propagation();
        cx.notify();
    }

    fn pinch(&mut self, event: &PinchEvent, _: &mut Window, cx: &mut Context<Self>) {
        if let Some(plot) = self
            .plot_bounds()
            .filter(|plot| plot.contains(&event.position))
            && event.delta.abs() > f32::EPSILON
        {
            let factor = (-event.delta).clamp(-0.6, 0.6).exp();
            self.viewport = self.viewport.zoom(
                factor,
                cursor_fraction(plot, event.position.x),
                self.available_bars(),
            );
            cx.stop_propagation();
            cx.notify();
        }
    }

    fn footer(&self, cx: &mut Context<Self>) -> Div {
        let range = self.viewport.range();
        let content = match self.replay {
            Replay::Inactive => {
                let hint = match self.drawing.tool {
                    DrawingTool::Horizontal => "Choose the price level.",
                    DrawingTool::Trend(None) => "Choose the trend line’s first point.",
                    DrawingTool::Trend(Some(_)) => "Choose the trend line’s second point.",
                    DrawingTool::Pointer if self.drawing.selected.is_some() => {
                        "Delete removes the selected drawing."
                    }
                    DrawingTool::Pointer => "Scroll to zoom · Drag to pan",
                };
                div().child(hint)
            }
            Replay::ChoosingStart => div().child("Select a bar to start replay."),
            Replay::Active { visible } => {
                let can_step = visible < self.bars.len();
                div()
                    .flex()
                    .items_center()
                    .gap_1()
                    .when(can_step, |row| {
                        row.child(
                            control(
                                "play",
                                if self.replay_clock.is_some() {
                                    "Pause"
                                } else {
                                    "Play"
                                },
                                false,
                            )
                            .on_click(cx.listener(|chart, _, _, cx| chart.toggle_playback(cx))),
                        )
                        .child(control("step", "Step", false).on_click(cx.listener(
                            |chart, _, _, cx| {
                                chart.replay_clock = None;
                                chart.advance_replay(1, cx);
                            },
                        )))
                        .child(
                            control(
                                "speed",
                                format!("Speed {}", REPLAY_SPEEDS[self.replay_speed].0),
                                false,
                            )
                            .on_click(cx.listener(
                                |chart, _, _, cx| {
                                    let playing = chart.replay_clock.take().is_some();
                                    chart.replay_speed =
                                        (chart.replay_speed + 1) % REPLAY_SPEEDS.len();
                                    if playing {
                                        chart.toggle_playback(cx);
                                    }
                                    cx.notify();
                                },
                            )),
                        )
                    })
                    .child(
                        div()
                            .ml_1()
                            .child(format!("Replay {visible}/{}", self.bars.len())),
                    )
            }
        };
        div()
            .flex_none()
            .flex()
            .justify_between()
            .items_center()
            .min_h(px(38.))
            .gap_2()
            .px_3()
            .py_1()
            .text_xs()
            .text_color(rgb(MUTED))
            .child(content)
            .when(!range.is_empty(), |row| {
                row.child(format!(
                    "{}–{} of {} bars",
                    range.start + 1,
                    range.end,
                    self.available_bars()
                ))
            })
    }

    fn plot(&self, cx: &mut Context<Self>) -> Stateful<Div> {
        let capture = self.scene.clone();
        let view = self.viewport.range();
        let frame = Frame {
            bars: self.bars.clone(),
            indicators: self.indicators.clone(),
            view,
            mode: self.mode,
            panels: self.panels,
            pointer: self.pointer,
            show_clock: self.show_clock,
            drawings: if matches!(self.replay, Replay::Active { .. }) {
                Arc::from([])
            } else {
                self.drawing.shapes.clone()
            },
            selected: self.drawing.selected,
            draft: match self.drawing.tool {
                DrawingTool::Trend(start) => start,
                _ => None,
            },
        };
        div()
            .id("price-plot")
            .track_focus(&self.focus)
            .tab_stop(true)
            .role(Role::Group)
            .aria_label("Price plot")
            .aria_description("Arrow keys pan. Plus and minus zoom. End resets the view.")
            .cursor(match self.drag {
                Some(_) => CursorStyle::ClosedHand,
                None => CursorStyle::Crosshair,
            })
            .on_key_down(cx.listener(Self::key_down))
            .on_mouse_down(MouseButton::Left, cx.listener(Self::start_drag))
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|chart, _, _, cx| {
                    chart.drag = None;
                    cx.notify();
                }),
            )
            .on_mouse_up_out(
                MouseButton::Left,
                cx.listener(|chart, _, _, cx| {
                    chart.reset_pointer();
                    cx.notify();
                }),
            )
            .on_mouse_move(cx.listener(Self::move_pointer))
            .on_hover(cx.listener(|chart, hovered: &bool, _, cx| {
                if !hovered && chart.pointer.take().is_some() {
                    cx.notify();
                }
            }))
            .on_scroll_wheel(cx.listener(Self::scroll))
            .on_pinch(cx.listener(Self::pinch))
            .flex_1()
            .min_h_0()
            .overflow_hidden()
            .border_b_1()
            .border_color(rgb(BORDER))
            .child(
                canvas(
                    move |bounds, _, _| {
                        let scene = frame.scene(bounds);
                        capture.set(scene);
                        (frame, scene)
                    },
                    |bounds, (frame, geometry), window, cx| {
                        if let Some(geometry) = geometry {
                            frame.paint(bounds, geometry, window, cx);
                        }
                    },
                )
                .size_full(),
            )
    }
}

impl Render for Chart {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let has_bars = !self.bars.is_empty();
        let summary = self.inspected_candle().map(|bar| {
            let stamp = if self.show_clock {
                format!(
                    "{} {} UTC",
                    timestamp_label(bar.timestamp, false),
                    timestamp_label(bar.timestamp, true)
                        .split_once(' ')
                        .map_or("", |(_, clock)| clock),
                )
            } else {
                timestamp_label(bar.timestamp, false)
            };
            div()
                .flex()
                .flex_wrap()
                .gap_x_3()
                .gap_y_1()
                .text_xs()
                .child(div().text_color(rgb(MUTED)).child(stamp))
                .children(
                    [
                        ("O", bar.open),
                        ("H", bar.high),
                        ("L", bar.low),
                        ("C", bar.close),
                    ]
                    .map(|(label, value)| format!("{label} {}", compact_value(value))),
                )
                .child(match bar.volume {
                    Some(value) => format!("Vol {}", compact_volume(value)),
                    None => "Vol —".into(),
                })
        });
        div()
            .size_full()
            .min_h_0()
            .flex()
            .flex_col()
            .overflow_hidden()
            .bg(rgb(SURFACE))
            .text_color(rgb(TEXT))
            .border_1()
            .border_color(rgb(BORDER))
            .rounded_md()
            .child(
                div()
                    .flex_none()
                    .flex()
                    .flex_col()
                    .gap_2()
                    .border_b_1()
                    .border_color(rgb(BORDER))
                    .px_3()
                    .py_2()
                    .child(self.toolbar(cx))
                    .child(div().min_h(px(18.)).children(summary)),
            )
            .when(has_bars, |element| element.child(self.plot(cx)))
            .when(!has_bars, |element| {
                element.child(
                    div()
                        .flex_1()
                        .flex()
                        .items_center()
                        .justify_center()
                        .text_color(rgb(MUTED))
                        .child("No price history to plot."),
                )
            })
            .child(self.footer(cx))
    }
}

fn control(
    id: &'static str,
    label: impl Into<gpui::SharedString>,
    selected: bool,
) -> Stateful<Div> {
    div()
        .id(id)
        .role(Role::Button)
        .tab_stop(true)
        .px_2()
        .py_1()
        .rounded_sm()
        .text_xs()
        .cursor_pointer()
        .bg(rgb(if selected { ACCENT_DIM } else { RAISED }))
        .hover(|style| style.bg(rgb(HOVER)))
        .focus(|style| style.bg(rgb(STRONG)))
        .child(label.into())
}

fn cursor_fraction(plot: Bounds<Pixels>, x: Pixels) -> f32 {
    ((x - plot.origin.x) / plot.size.width).clamp(0., 1.)
}

fn pointer_bar(plot: Bounds<Pixels>, x: Pixels, bars: usize) -> usize {
    ((cursor_fraction(plot, x) * bars as f32) as usize).min(bars - 1)
}
