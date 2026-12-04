    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{ERROR_CANCELLED, GetLastError, HANDLE};
    use windows::Win32::Security::{
        DuplicateTokenEx, GetTokenInformation, SecurityImpersonation, TokenElevation, TokenPrimary,
        TOKEN_ADJUST_DEFAULT, TOKEN_ADJUST_SESSIONID, TOKEN_ASSIGN_PRIMARY, TOKEN_DUPLICATE,
        TOKEN_ELEVATION, TOKEN_QUERY,
    };
    use windows::Win32::System::Com::COINIT_DISABLE_OLE1DDE;
    use windows::Win32::System::Threading::{
        CreateProcessWithTokenW, GetCurrentProcess, OpenProcessToken, CREATE_UNICODE_ENVIRONMENT,
        LOGON_WITH_PROFILE, PROCESS_INFORMATION, PROCESS_QUERY_INFORMATION, STARTUPINFOW,
    };
    use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW};
    use windows::Win32::UI::WindowsAndMessaging::{GetShellWindow, SW_SHOWNORMAL};

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct LaunchElevatedResult {
        pub launched: bool,
        pub cancelled: bool,
    }

    pub fn is_elevated() -> Result<bool, String> {
        unsafe {
            let mut token = HANDLE::default();
            OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token)
                .map_err(|error| format!("OpenProcessToken failed: {error}"))?;

            let mut elevation = TOKEN_ELEVATION::default();
            let mut return_length = 0u32;
            let query_result = GetTokenInformation(
                token,
                TokenElevation,
                Some((&mut elevation as *mut TOKEN_ELEVATION).cast()),
                std::mem::size_of::<TOKEN_ELEVATION>() as u32,
                &mut return_length,
            );
            let _ = CloseHandle(token);

            query_result.map_err(|error| format!("GetTokenInformation failed: {error}"))?;
            Ok(elevation.TokenIsElevated != 0)
        }
    }

    pub fn launch_elevated(
        exe_path: &str,
        cwd: Option<&str>,
        args: &[String],
    ) -> Result<LaunchElevatedResult, String> {
        let verb = HSTRING::from("runas");
        let file = HSTRING::from(exe_path);
        let joined_args = join_windows_args(args);
        let params = if joined_args.is_empty() {
            None
        } else {
            Some(HSTRING::from(joined_args))
        };
        let directory = cwd.filter(|value| !value.is_empty()).map(HSTRING::from);

        unsafe {
            let com_result =
                CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
            let should_uninit = com_result.is_ok();

            let mut info = SHELLEXECUTEINFOW {
                cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
                fMask: SEE_MASK_NOASYNC,
                lpVerb: PCWSTR(verb.as_ptr()),
                lpFile: PCWSTR(file.as_ptr()),
                lpParameters: params
                    .as_ref()
                    .map_or(PCWSTR::null(), |value| PCWSTR(value.as_ptr())),
                lpDirectory: directory
                    .as_ref()
                    .map_or(PCWSTR::null(), |value| PCWSTR(value.as_ptr())),
                nShow: SW_SHOWNORMAL.0,
                ..Default::default()
            };

            let execute_result = ShellExecuteExW(&mut info);
            let last_error = GetLastError();

            if should_uninit {
                CoUninitialize();
            }

            match execute_result {
                Ok(()) => Ok(LaunchElevatedResult {
                    launched: true,
                    cancelled: false,
                }),
                Err(error) => {
                    if last_error == ERROR_CANCELLED
                        || error.code() == ERROR_CANCELLED.to_hresult()
                    {
                        Ok(LaunchElevatedResult {
                            launched: false,
                            cancelled: true,
                        })
                    } else {
                        Err(format!("ShellExecuteExW(runas) failed: {error}"))
                    }
                }
            }
        }
    }

    pub fn launch_unelevated(
        exe_path: &str,
        cwd: Option<&str>,
        args: &[String],
    ) -> Result<(), String> {
        unsafe {
            let shell_hwnd = GetShellWindow();
            if shell_hwnd.0.is_null() {
                return Err("Windows desktop shell window is not available.".to_string());
            }

            let mut shell_pid = 0u32;
            GetWindowThreadProcessId(shell_hwnd, Some(&mut shell_pid));
            if shell_pid == 0 {
                return Err("Could not determine Windows desktop shell process ID.".to_string());
            }

            let shell_process = OpenProcess(PROCESS_QUERY_INFORMATION, false, shell_pid)
                .map_err(|error| format!("OpenProcess(shell) failed: {error}"))?;

            let mut shell_token = HANDLE::default();
            let open_token_result =
                OpenProcessToken(shell_process, TOKEN_DUPLICATE, &mut shell_token);
            let _ = CloseHandle(shell_process);
            open_token_result
                .map_err(|error| format!("OpenProcessToken(shell) failed: {error}"))?;

            let mut primary_token = HANDLE::default();
            let duplicate_result = DuplicateTokenEx(
                shell_token,
                TOKEN_QUERY
                    | TOKEN_ASSIGN_PRIMARY
                    | TOKEN_DUPLICATE
                    | TOKEN_ADJUST_DEFAULT
                    | TOKEN_ADJUST_SESSIONID,
                None,
                SecurityImpersonation,
                TokenPrimary,
                &mut primary_token,
            );
            let _ = CloseHandle(shell_token);
            duplicate_result.map_err(|error| format!("DuplicateTokenEx failed: {error}"))?;

            let mut command_line_parts = vec![quote_windows_arg(exe_path)];
            command_line_parts.extend(args.iter().map(|arg| quote_windows_arg(arg)));
            let mut command_line: Vec<u16> = command_line_parts
                .join(" ")
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();

            let application = HSTRING::from(exe_path);
            let directory = cwd.filter(|value| !value.is_empty()).map(HSTRING::from);
            let startup_info = STARTUPINFOW {
                cb: std::mem::size_of::<STARTUPINFOW>() as u32,
                ..Default::default()
            };
            let mut process_info = PROCESS_INFORMATION::default();

            let create_result = CreateProcessWithTokenW(
                primary_token,
                LOGON_WITH_PROFILE,
                PCWSTR(application.as_ptr()),
                Some(PWSTR(command_line.as_mut_ptr())),
                CREATE_UNICODE_ENVIRONMENT,
                None,
                directory
                    .as_ref()
                    .map_or(PCWSTR::null(), |value| PCWSTR(value.as_ptr())),
                &startup_info,
                &mut process_info,
            );
            let _ = CloseHandle(primary_token);

            create_result.map_err(|error| format!("CreateProcessWithTokenW failed: {error}"))?;
            let _ = CloseHandle(process_info.hThread);
            let _ = CloseHandle(process_info.hProcess);
            Ok(())
        }
    }

    fn join_windows_args(args: &[String]) -> String {
        args.iter()
            .map(|arg| quote_windows_arg(arg))
            .collect::<Vec<_>>()
            .join(" ")
    }

    fn quote_windows_arg(arg: &str) -> String {
        if !arg.is_empty() && !arg.chars().any(|ch| ch == ' ' || ch == '\t' || ch == '"') {
            return arg.to_string();
        }

        let mut quoted = String::with_capacity(arg.len() + 2);
        quoted.push('"');
        let mut backslashes = 0usize;

        for ch in arg.chars() {
            match ch {
                '\\' => {
                    backslashes += 1;
                }
                '"' => {
                    for _ in 0..(backslashes * 2 + 1) {
                        quoted.push('\\');
                    }
                    quoted.push('"');
                    backslashes = 0;
                }
                _ => {
                    for _ in 0..backslashes {
                        quoted.push('\\');
                    }
                    backslashes = 0;
                    quoted.push(ch);
                }
            }
        }

        for _ in 0..(backslashes * 2) {
            quoted.push('\\');
        }
        quoted.push('"');
        quoted
    }
