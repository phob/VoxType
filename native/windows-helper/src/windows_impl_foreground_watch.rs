    // Reports the foreground window as it changes, so VoxType never polls `active-window`. Prints the
    // active-window JSON for the current foreground window at start, then once per
    // EVENT_SYSTEM_FOREGROUND. The process exits when stdin closes, so it never outlives VoxType.
    use windows::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
    use windows::Win32::UI::WindowsAndMessaging::{EVENT_SYSTEM_FOREGROUND, WINEVENT_OUTOFCONTEXT};

    pub fn watch_foreground() -> Result<(), String> {
        thread::spawn(|| {
            let mut sink = Vec::new();
            let _ = io::stdin().lock().read_until(0, &mut sink);
            std::process::exit(0);
        });

        print_foreground_window();

        let hook = unsafe {
            SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                None,
                Some(foreground_changed),
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            )
        };
        if hook.is_invalid() {
            return Err("Could not watch foreground window changes.".to_string());
        }

        // Out-of-context events are delivered to this thread while it pumps messages.
        let mut message = MSG::default();
        unsafe {
            while GetMessageW(&mut message, None, 0, 0).as_bool() {
                DispatchMessageW(&message);
            }
        }

        Ok(())
    }

    unsafe extern "system" fn foreground_changed(
        _hook: HWINEVENTHOOK,
        _event: u32,
        _hwnd: HWND,
        _id_object: i32,
        _id_child: i32,
        _event_thread: u32,
        _event_time: u32,
    ) {
        print_foreground_window();
    }

    fn print_foreground_window() {
        // Between two foreground windows there can briefly be none; the next event reports the new one.
        let Ok(window) = get_active_window() else {
            return;
        };
        let line = serde_json::to_string(&window).expect("serialize active window");
        let mut stdout = io::stdout().lock();
        if writeln!(stdout, "{line}").and_then(|_| stdout.flush()).is_err() {
            std::process::exit(0);
        }
    }
