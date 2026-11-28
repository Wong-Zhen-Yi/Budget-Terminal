mod articles_view;
mod chart;
mod finance_view;
mod markets_view;
mod ui;

use budget_terminal_gpui::{
    backup,
    dictionary::Dictionary,
    dictionary_state::{DictionaryState, Writer},
};
use gpui::{
    App, AppContext, Bounds, QuitMode, TitlebarOptions, WindowBounds, WindowOptions, px, size,
};
use gpui_ce_elements::editable_text::actions::{DEFAULT_INPUT_CONTEXT, default_bindings};
use std::{
    env,
    fs::OpenOptions,
    path::{Path, PathBuf},
    process::ExitCode,
    sync::Arc,
};

#[cfg(target_os = "macos")]
gpui::actions!(budget_terminal, [Quit]);

fn open_terminal(cx: &mut App, directory: PathBuf, writer: Arc<Writer>) -> Result<(), String> {
    let dictionary = Dictionary::load().map_err(|_| "The bundled dictionary could not be read.")?;
    let state = DictionaryState::load(&directory);
    let bounds = Bounds::centered(None, size(px(1180.), px(760.)), cx);
    let options = WindowOptions {
        titlebar: Some(TitlebarOptions {
            title: Some("Budget Terminal · GPUI".into()),
            ..Default::default()
        }),
        window_bounds: Some(WindowBounds::Windowed(bounds)),
        window_min_size: Some(size(px(760.), px(540.))),
        ..Default::default()
    };
    cx.open_window(options, |_, cx| {
        cx.new(|cx| ui::Terminal::new(directory, dictionary, state, writer, cx))
    })
    .map_err(|error| format!("Could not open the native window: {error}"))?;
    cx.activate(true);
    Ok(())
}

fn run() -> Result<(), String> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    match args.as_slice() {
        [version] if version == "--version" => {
            println!("budget-terminal-gpui {}", env!("CARGO_PKG_VERSION"));
            return Ok(());
        }
        [command, symbol] if command == "probe-market" => {
            use budget_terminal_gpui::market::{Market, Priority, Range};
            let data = tempfile::tempdir().map_err(|_| "Could not create the temporary market cache.")?;
            let symbol = symbol.to_str().ok_or("Ticker must be UTF-8.")?;
            let service = Market::new(data.path().to_owned());
            let response = service.load(symbol, Range::Month, Priority::Interactive, true);
            if let Some(error) = response.provider_error.or(response.cache_error) {
                return Err(error.to_string());
            }
            let series = response.series.ok_or("No series returned.")?;
            let cache = service.cached(symbol, Range::Month).map_err(|error| error.to_string())?;
            if !cache.is_some_and(|cached| cached.bars == series.bars) {
                return Err("The market cache did not reproduce the provider series.".into());
            }
            println!("Yahoo returned and cached {} bars for {symbol}.", series.bars.len());
            return Ok(());
        }
        [command, file] if command == "import-backup" => {
            let backup = backup::import(&backup::data_directory()?, Path::new(file))?;
            for (count, description) in backup.counts() {
                println!("{description}: {count}");
            }
            return Ok(());
        }
        [] => {}
        _ => return Err("Usage: budget-terminal-gpui [--version | import-backup <file> | probe-market <symbol>]".into()),
    }
    let directory = backup::data_directory()?;
    backup::create_private_directory(&directory)
        .map_err(|_| "Could not prepare native app data.")?;
    let instance = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(directory.join("desktop.lock"))
        .map_err(|_| "Could not open the native app lock.")?;
    instance
        .try_lock()
        .map_err(|_| "Budget Terminal GPUI is already running or its data folder is locked.")?;
    let writer = Arc::new(Writer::start(directory.clone()));
    let active_writer = Arc::clone(&writer);
    let application = gpui_platform::application().with_quit_mode(if cfg!(target_os = "macos") {
        QuitMode::Explicit
    } else {
        QuitMode::LastWindowClosed
    });
    #[cfg(target_os = "macos")]
    {
        let directory = directory.clone();
        let writer = Arc::clone(&writer);
        application.on_reopen(move |cx| {
            if cx.windows().is_empty() {
                if let Err(error) = open_terminal(cx, directory.clone(), Arc::clone(&writer)) {
                    eprintln!("{error}");
                }
            }
        });
    }
    application.run(move |cx| {
        cx.bind_keys(default_bindings().as_keybindings(Some(DEFAULT_INPUT_CONTEXT)));
        #[cfg(target_os = "macos")]
        {
            cx.on_action(|_: &Quit, cx| cx.quit());
            cx.bind_keys([gpui::KeyBinding::new("cmd-q", Quit, None)]);
            cx.set_menus([gpui::Menu::new("Budget Terminal")
                .items([gpui::MenuItem::action("Quit Budget Terminal", Quit)])]);
        }
        if let Err(error) = open_terminal(cx, directory, active_writer) {
            eprintln!("{error}");
            std::process::exit(1);
        }
    });
    drop(writer);
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}
