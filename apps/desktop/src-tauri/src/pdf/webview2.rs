//! WebView2 `PrintToPdf`: Chromium's print layout, as in "Save as PDF".

use std::path::PathBuf;

use tauri::WebviewWindow;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT, ICoreWebView2_7, ICoreWebView2Environment6,
};
use webview2_com::PrintToPdfCompletedHandler;
use windows::core::{HSTRING, Interface};

use super::{Done, page};

const MM_PER_INCH: f64 = 25.4;

pub fn start(window: &WebviewWindow, path: PathBuf, done: Done) -> Result<(), String> {
    window
        .with_webview(move |webview| {
            let finished = done.clone();
            let handler = PrintToPdfCompletedHandler::create(Box::new(move |result, ok| {
                let _ = finished.send(match result {
                    Ok(()) if ok => Ok(()),
                    _ => Err("The PDF could not be written.".to_owned()),
                });
                Ok(())
            }));
            // SAFETY: called on the UI thread that owns the controller and environment.
            let started = unsafe {
                (|| -> windows::core::Result<()> {
                    let core: ICoreWebView2_7 = webview.controller().CoreWebView2()?.cast()?;
                    let environment: ICoreWebView2Environment6 = webview.environment().cast()?;
                    let settings = environment.CreatePrintSettings()?;
                    settings.SetOrientation(COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT)?;
                    settings.SetShouldPrintBackgrounds(true)?;
                    settings.SetShouldPrintHeaderAndFooter(false)?;
                    settings.SetPageWidth(page::WIDTH_MM / MM_PER_INCH)?;
                    settings.SetPageHeight(page::HEIGHT_MM / MM_PER_INCH)?;
                    settings.SetMarginTop(page::MARGIN_Y_MM / MM_PER_INCH)?;
                    settings.SetMarginBottom(page::MARGIN_Y_MM / MM_PER_INCH)?;
                    settings.SetMarginLeft(page::MARGIN_X_MM / MM_PER_INCH)?;
                    settings.SetMarginRight(page::MARGIN_X_MM / MM_PER_INCH)?;
                    core.PrintToPdf(&HSTRING::from(path.as_os_str()), &settings, &handler)
                })()
            };
            if let Err(error) = started {
                let _ = done.send(Err(error.to_string()));
            }
        })
        .map_err(|error| error.to_string())
}
