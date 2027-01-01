use tauri::Manager;

mod account_identity;
mod agent_dock;
mod app_icon;
mod app_update;
#[cfg(target_os = "macos")]
mod appsnap;
mod artifacts;
mod automations;
mod azure_devops;
mod background_work;
pub mod browser;
#[cfg(all(target_os = "macos", feature = "runtime-proof"))]
pub mod browser_download_runtime_proof;
#[cfg(all(target_os = "macos", feature = "runtime-proof"))]
pub mod browser_lifecycle_runtime_proof;
#[cfg(all(target_os = "macos", feature = "runtime-proof"))]
pub mod browser_runtime_proof;
mod browser_vault;
#[cfg(canvas_feature)]
mod canvas;
#[cfg(canvas_feature)]
mod canvas_bridge;
#[cfg(canvas_feature)]
mod canvas_locks;
#[cfg(canvas_feature)]
mod canvas_store;
#[cfg(all(feature = "runtime-proof", canvas_feature))]
pub mod canvas_worker_runtime_proof;
mod chat_background;
mod chat_workspace;
mod checkpoint;
mod codex_vibe_store;
mod computer_use;
mod computer_use_agent;
#[cfg(target_os = "macos")]
mod computer_use_ax;
#[cfg(target_os = "linux")]
mod computer_use_linux;
#[cfg(all(target_os = "macos", feature = "runtime-proof"))]
pub mod computer_use_runtime_proof;
#[cfg(target_os = "windows")]
mod computer_use_windows;
mod control;
pub mod control_cli;
mod crash_report;
mod crew_bridges;
mod crew_local_api;
mod crew_reliability;
mod crew_vault;
mod cursor_admin;
mod cursor_store;
mod debugger;
mod devin_config;
mod devin_usage;
mod diagnostics;
mod dictation;
mod dynamic_island;
mod external_access;
mod external_editor;
mod feedback;
mod feedback_inbox;
mod fs;
mod fx_credits;
mod gitlab;
mod harness;
mod harness_updates;
mod hermes_usage;
mod hooks;
mod hotkeys;
mod inbox_media;
mod integration_secrets;
mod jira;
mod jsonc;
mod keep_awake;
mod library;
mod linear;
mod link_preview;
mod local_prompt;
mod local_servers;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
mod macos_background;
mod mcp;
mod mcp_connectors;
mod menu;
mod mobile;
mod notes;
mod notifications;
mod observability;
mod pasteboard;
mod pi_usage;
mod pinned_messages;
mod project_logo;
mod provider_import;
mod provider_runtime;
mod provider_session_transfer;
mod pty;
#[cfg(target_os = "macos")]
mod quick_composer;
mod quota_history;
mod rate_limits;
mod reminders;
mod remote;
mod remote_notice;
mod remote_ssh;
mod resources;
#[cfg(all(target_os = "macos", feature = "runtime-proof"))]
pub mod runtime_proof;
#[cfg(any(unix, windows))]
pub mod saved_pty;
mod screen_ask;
mod search;
mod session_goal;
mod session_notes;
mod session_store;
mod skills;
pub mod ssh_askpass;
mod teammates;
mod teammates_browser;
mod teammates_budget;
mod teammates_channels;
mod teammates_diff;
mod teammates_followups;
mod teammates_git;
mod teammates_mcp_acl;
mod teammates_mcp_enforce;
mod teammates_packs;
mod teammates_pins;
mod teammates_supervisor;
mod teammates_tables;
mod teammates_threads;
mod teammates_trace;
mod teammates_warroom;
mod teammates_watch_ext;
mod telemetry;
#[cfg(test)]
mod telemetry_contract_tests;
mod theme_library;
mod theme_palettes;
mod todos;
mod tool_detail;
#[cfg(target_os = "macos")]
mod trackpad_zoom;
#[cfg(target_os = "windows")]
mod tray;
mod usage;
mod user_profile;
mod vibe;
#[cfg(target_os = "macos")]
mod vibe_chat;
mod vibe_transcript;
mod window;
mod window_transfer;
#[cfg(windows)]
mod windows;
mod worktree_lifecycle;
mod worktrees;

#[tauri::command]
fn default_cwd() -> String {
    if let Ok(cwd) = std::env::current_dir() {
        return fs::path_to_js(&cwd);
    }
    dirs_home()
        .map(|home| fs::path_to_js(std::path::Path::new(&home)))
        .unwrap_or_else(|| "~".into())
}

#[tauri::command]
fn home_dir() -> String {
    dirs_home()
        .map(|home| fs::path_to_js(std::path::Path::new(&home)))
        .unwrap_or_else(|| "~".into())
}

pub(crate) struct PasswdIdentity {
    pub home: String,
    pub user: String,
    pub full_name: String,
    pub shell: String,
}

pub(crate) fn dirs_home() -> Option<String> {
    #[cfg(windows)]
    let keys = ["USERPROFILE", "HOME"];
    #[cfg(not(windows))]
    let keys = ["HOME", "USERPROFILE"];
    for key in keys {
        if let Some(home) = std::env::var_os(key) {
            let home = home.to_string_lossy().into_owned();
            if !home.is_empty() {
                return Some(home);
            }
        }
    }
    match (std::env::var("HOMEDRIVE"), std::env::var("HOMEPATH")) {
        (Ok(drive), Ok(path)) if !drive.is_empty() && !path.is_empty() => {
            Some(format!("{drive}{path}"))
        }
        _ => passwd_identity().map(|id| id.home),
    }
}

pub(crate) fn hide_window_console(cmd: &mut std::process::Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(WINDOWS_BACKGROUND_CREATION_FLAGS);
    }
    let _ = cmd;
}

#[cfg(windows)]
const WINDOWS_BACKGROUND_CREATION_FLAGS: u32 = 0x0800_0000;

#[cfg(all(test, windows))]
mod background_command_tests {
    use super::*;

    #[test]
    fn background_commands_keep_piped_output_and_exit_status() {
        assert_eq!(WINDOWS_BACKGROUND_CREATION_FLAGS, 0x0800_0000);

        let mut cmd = std::process::Command::new("cmd.exe");
        cmd.args(["/D", "/C", "(echo stdout)&(echo stderr 1>&2)&exit /b 7"]);
        hide_window_console(&mut cmd);

        let output = cmd.output().expect("background command should run");
        assert_eq!(output.status.code(), Some(7));
        assert!(String::from_utf8_lossy(&output.stdout).contains("stdout"));
        assert!(String::from_utf8_lossy(&output.stderr).contains("stderr"));
    }
}

// EXTERNAL(macOS): Finder-launched `.app` bundles often omit `HOME`, `USER`, and `SHELL`,
// requiring a `passwd` database fallback so CLIs can locate `~/.fx` and the login keychain.
pub(crate) fn passwd_identity() -> Option<PasswdIdentity> {
    #[cfg(unix)]
    {
        let uid = unsafe { libc::getuid() };
        let mut buf = vec![0u8; 4096];
        let mut pwd = unsafe { std::mem::zeroed::<libc::passwd>() };
        let mut result = std::ptr::null_mut::<libc::passwd>();
        let rc = unsafe {
            libc::getpwuid_r(
                uid,
                &mut pwd,
                buf.as_mut_ptr() as *mut libc::c_char,
                buf.len(),
                &mut result,
            )
        };
        if rc != 0 || result.is_null() {
            return None;
        }
        unsafe {
            let user = std::ffi::CStr::from_ptr(pwd.pw_name)
                .to_string_lossy()
                .into_owned();
            let home = std::ffi::CStr::from_ptr(pwd.pw_dir)
                .to_string_lossy()
                .into_owned();
            let shell = std::ffi::CStr::from_ptr(pwd.pw_shell)
                .to_string_lossy()
                .into_owned();
            let full_name = if pwd.pw_gecos.is_null() {
                String::new()
            } else {
                std::ffi::CStr::from_ptr(pwd.pw_gecos)
                    .to_string_lossy()
                    .split(',')
                    .next()
                    .unwrap_or_default()
                    .to_string()
            };
            if user.is_empty() || home.is_empty() {
                return None;
            }
            Some(PasswdIdentity {
                home,
                user,
                full_name,
                shell,
            })
        }
    }
    #[cfg(not(unix))]
    {
        None
    }
}

#[tauri::command]
fn set_traffic_lights_visible(
    #[allow(unused_variables)] window: tauri::Window,
    #[allow(unused_variables)] visible: bool,
) {
    #[cfg(target_os = "macos")]
    macos::set_visible(&window, visible);
}

#[tauri::command]
fn set_dock_badge(
    #[allow(unused_variables)] window: tauri::Window,
    #[allow(unused_variables)] count: u32,
) {
    #[cfg(target_os = "macos")]
    macos::set_window_badge(&window, count);
}

#[tauri::command]
fn signature_haptic(#[allow(unused_variables)] window: tauri::Window) {
    #[cfg(target_os = "macos")]
    if window.is_focused().unwrap_or(false) {
        use objc2_app_kit::{
            NSHapticFeedbackManager, NSHapticFeedbackPattern, NSHapticFeedbackPerformanceTime,
            NSHapticFeedbackPerformer,
        };
        let _ = window.run_on_main_thread(|| {
            NSHapticFeedbackManager::defaultPerformer().performFeedbackPattern_performanceTime(
                NSHapticFeedbackPattern::Generic,
                NSHapticFeedbackPerformanceTime::Now,
            );
        });
    }
}

#[tauri::command]
fn set_trackpad_zoom_enabled(
    #[allow(unused_variables)] window: tauri::Window,
    #[allow(unused_variables)] enabled: bool,
) {
    #[cfg(target_os = "macos")]
    trackpad_zoom::set_enabled(&window, enabled);
}

// EXTERNAL(WebView2): Building a Tauri window from a synchronous command deadlocks WebView2 on
// Windows and leaves the new window blank, requiring an `async` command.
#[tauri::command]
async fn open_new_window(app: tauri::AppHandle) -> Result<(), String> {
    window::open_new_window(&app)
}

fn should_request_quit(code: Option<i32>) -> bool {
    code.is_some() || cfg!(any(target_os = "linux", target_os = "windows"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    #[cfg(all(debug_assertions, target_os = "macos"))]
    {
        let version = context.package_info().version.to_string();
        let bundle_version = context
            .config()
            .bundle
            .macos
            .bundle_version
            .as_deref()
            .unwrap_or(&version);
        macos::ensure_dev_bundle(&version, bundle_version);
    }
    #[cfg(target_os = "macos")]
    macos::register_spellcheck_default();
    #[cfg(windows)]
    windows::initialize().expect("Failed to initialize Windows process safety");
    let builder = tauri::Builder::default();
    #[cfg(target_os = "windows")]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
        let _ = window::show_hidden_or_open_new(app);
    }));
    let builder = builder
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(hotkeys::dispatched)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_filter(window::is_workspace_window)
                .build(),
        )
        .register_uri_scheme_protocol(artifacts::HTML_SCHEME, |ctx, request| {
            artifacts::serve_html(ctx.app_handle(), &request)
        })
        .manage(app_update::AppUpdate::default())
        .manage(harness::HarnessHost::new())
        .manage(pty::PtyHost::new())
        .manage(debugger::service::DebugService::new())
        .manage(remote::RemoteConnections::default())
        .manage(window_transfer::WindowTransferState::new())
        .manage(keep_awake::KeepAwakeState::default())
        .manage(dynamic_island::DynamicIslandStore::default())
        .manage(crew_reliability::CrewReliabilityManager::default())
        .manage(crew_local_api::CrewLocalApiState::default())
        .manage(crew_bridges::CrewBridgesState::default())
        .manage(theme_library::ThemeLibrary::default());
    #[cfg(canvas_feature)]
    let builder = builder
        .register_uri_scheme_protocol(canvas::CANVAS_SCHEME, |ctx, request| {
            canvas::serve_asset(ctx.app_handle(), &request)
        })
        .manage(canvas::RenderHub::default())
        .manage(canvas_locks::CanvasWorkLocks::default())
        .manage(canvas::ChatSelectionStore::default())
        .manage(canvas_bridge::CanvasBridgeHost::default())
        .manage(canvas_bridge::CanvasQaSettings::default());
    let app = builder
        .setup(|app| {
            #[cfg(any(unix, windows))]
            app.state::<pty::PtyHost>()
                .set_saved_root(app.path().app_local_data_dir()?.join("cli-terminals"));
            harness::warm_login_shell_env();
            diagnostics::start();
            telemetry::mark_process_start(app.handle());
            telemetry::install_panic_marker(app.handle());
            crash_report::install_crash_capture(app.handle());
            harness::reap_orphaned_harness_processes();
            session_store::init(app.handle())?;
            teammates_supervisor::init(app.handle());
            crew_bridges::init(app.handle());
            control::init(app.handle())?;
            browser::init(app.handle())?;
            computer_use::init(app.handle());
            browser_vault::commands::init(app.handle())?;
            browser_vault::commands::start_idle_guard(app.handle());
            mcp_connectors::init(app.handle())?;
            external_access::init(app.handle())?;
            if let Err(error) = mobile::commands::init(app.handle()) {
                eprintln!("mobile access is unavailable: {error}");
            }
            crew_reliability::follow_power_source(app.handle());
            reminders::init(app.handle());
            checkpoint::init(app.handle())?;
            menu::install(app.handle())?;
            #[cfg(target_os = "windows")]
            tray::install(app.handle())?;
            screen_ask::init(app.handle());
            #[cfg(target_os = "macos")]
            {
                quick_composer::init(app.handle())?;
                appsnap::init(app.handle());
                vibe_chat::init(app.handle())?;
                macos::install_dock_menu(app.handle());
                if let Some(window) = app.get_window("main") {
                    macos::install(&window);
                }
            }
            #[cfg(not(target_os = "macos"))]
            {
                if let Some(window) = app.get_window("main") {
                    let _ = window.set_decorations(false);
                    let _ = window.set_shadow(true);
                }
            }
            Ok(())
        })
        .on_menu_event(|app, event| {
            menu::dispatch(app, event.id().as_ref());
        })
        .invoke_handler(tauri::generate_handler![
            app_update::app_update_status,
            app_update::app_update_install,
            app_update::app_update_restart,
            app_icon::app_icon_set,
            mobile::commands::mobile_status,
            mobile::commands::mobile_enable,
            mobile::commands::mobile_retry,
            mobile::commands::mobile_accept_origin,
            mobile::commands::mobile_invite,
            mobile::commands::mobile_cancel_invite,
            mobile::commands::mobile_answer_pairing,
            mobile::commands::mobile_set_grants,
            mobile::commands::mobile_rename_device,
            mobile::commands::mobile_revoke,
            mobile::commands::mobile_forget_all,
            mobile::commands::mobile_grant_shell,
            mobile::commands::mobile_close_shell,
            mobile::commands::mobile_approve_preview,
            mobile::commands::mobile_remove_preview,
            mobile::commands::mobile_confirm,
            mobile::commands::mobile_keep_awake,
            mobile::commands::mobile_login_item,
            mobile::commands::mobile_set_login_item,
            mobile::commands::mobile_preview_panes,
            mobile::commands::mobile_owner_register,
            mobile::commands::mobile_owner_publish,
            mobile::commands::mobile_owner_reply,
            signature_haptic,
            computer_use::computer_use_status,
            computer_use::computer_use_request_approval,
            computer_use::computer_use_grant,
            computer_use::computer_use_revoke,
            computer_use::computer_use_kill,
            computer_use::computer_use_request_rearm,
            computer_use::computer_use_observe,
            computer_use::computer_use_action,
            browser::browser_teach_drain,
            browser::browser_open_pane,
            browser::browser_close_pane,
            browser::browser_snapshot_url,
            browser::browser_close_popup,
            browser::browser_approve_download,
            browser::browser_cancel_download,
            browser::browser_close_session,
            browser::browser_register_session,
            browser::browser_mcp_server,
            browser::browser_set_bounds,
            browser::browser_set_visible,
            browser::browser_navigate,
            browser::browser_reload,
            browser::browser_back,
            browser::browser_forward,
            browser::browser_open_external,
            browser::browser_set_access,
            browser::browser_take_over,
            browser::browser_hand_back,
            browser::browser_session_state,
            browser::browser_page_tools,
            browser::browser_set_page_tools,
            browser_vault::commands::browser_vault_status,
            browser_vault::commands::browser_vault_setup_master,
            browser_vault::commands::browser_vault_change_master,
            browser_vault::commands::browser_vault_unlock,
            browser_vault::commands::browser_vault_lock,
            browser_vault::commands::browser_vault_configure,
            browser_vault::commands::browser_vault_save_login,
            browser_vault::commands::browser_vault_remove_login,
            browser_vault::commands::browser_vault_reveal,
            browser_vault::commands::browser_vault_fill,
            browser_vault::commands::browser_vault_accept_capture,
            browser_vault::commands::browser_vault_dismiss_capture,
            browser_vault::cookies::browser_vault_cookie_sources,
            browser_vault::cookies::browser_vault_import_cookies,
            browser::annotations::browser_annotate_start,
            browser::annotations::browser_annotate_collect,
            browser::annotations::browser_annotate_stop,
            mcp_connectors::commands::connector_presets,
            mcp_connectors::commands::connector_list,
            mcp_connectors::commands::connector_status,
            mcp_connectors::commands::connector_connect,
            mcp_connectors::commands::connector_disconnect,
            external_access::external_integrations,
            external_access::external_create,
            external_access::external_pairing,
            external_access::external_revoke,
            external_access::external_audit,
            external_access::external_respond,
            remote::remote_machines,
            remote::remote_connect,
            remote::remote_pair_tunnel,
            remote::remote_disconnect,
            remote::remote_request,
            remote::remote_ssh_begin,
            remote::remote_ssh_reconnect,
            remote::remote_ssh_poll,
            remote::remote_ssh_answer,
            remote::remote_ssh_cancel,
            remote::remote_health,
            remote::remote_set_auto_reconnect,
            remote::remote_auto_reconnect,
            control::control_enable,
            control::control_disable,
            control::control_reply,
            control::control_save,
            control::control_load,
            control::control_scopes,
            control::control_write_path,
            control::control_attach_worker,
            control::control_authorize_turn,
            control::control_turn_finished,
            control::app_cli_path,
            control::control_headless_create,
            control::control_headless_attach,
            control::control_headless_attach_worker,
            control::control_headless_revoke,
            control::control_headless_status,
            default_cwd,
            home_dir,
            dictation::dictation_start,
            dictation::dictation_stop,
            notifications::notification_permission,
            notifications::request_notification_permission,
            notifications::show_notification,
            notifications::open_notification_settings,
            reminders::reminder_list,
            reminders::reminder_set,
            reminders::reminder_clear,
            local_servers::local_servers_list,
            local_servers::local_servers_stop,
            debugger::debug_start,
            debugger::debug_action,
            debugger::debug_poll,
            reminders::reminder_configure,
            reminders::reminder_take_open,
            reminders::reminder_register_window,
            reminders::reminder_open,
            automations::automations_list,
            automations::automations_upsert,
            automations::automations_delete,
            automations::automation_runs_list,
            automations::automation_runs_recover,
            automations::automation_run_now,
            automations::automations_claim_due,
            automations::automations_claim_event,
            automations::automation_run_update,
            external_editor::list_external_editors,
            external_editor::open_in_external_editor,
            fs::resolve_project_location,
            fs::open_path_with_default_app,
            fs::list_dir,
            fs::list_project_files,
            fs::git_diff_stats,
            fs::git_diff_index,
            fs::git_diff_files,
            fs::git_file_diff,
            fs::git_diff_compare_files,
            fs::git_diff_compare_file,
            fs::git_blame_line,
            fs::git_history,
            fs::git_commit_files,
            fs::git_commit_file_diff,
            fs::git_stage_file,
            fs::git_stage_contents,
            fs::git_unstage_file,
            fs::git_discard_file,
            fs::git_discard_all,
            fs::git_stage_all,
            fs::git_unstage_all,
            fs::git_commit,
            fs::git_locate_files,
            fs::git_head_message,
            fs::git_staged_context,
            fs::git_push,
            fs::git_pull,
            fs::git_sync,
            fs::git_range_context,
            fs::git_pr_status,
            fs::git_pr_create,
            fs::git_github_status,
            fs::git_github_repo,
            fs::git_github_repositories,
            fs::git_github_work_item,
            fs::git_github_work_items,
            fs::git_github_work_item_details,
            fs::git_github_work_item_thread,
            fs::git_github_work_item_comment,
            fs::git_github_pr_action,
            fs::git_github_pr_diff,
            fs::git_github_pr_checks,
            fs::git_github_check_details,
            inbox_media::fetch_inbox_media,
            gitlab::gitlab_status,
            gitlab::gitlab_set_config,
            gitlab::gitlab_repo,
            gitlab::gitlab_list_work_items,
            gitlab::gitlab_list_todos,
            gitlab::gitlab_work_item_details,
            gitlab::gitlab_work_item_thread,
            gitlab::gitlab_work_item_comment,
            gitlab::gitlab_mr_diff,
            azure_devops::azure_devops_status,
            azure_devops::azure_devops_set_config,
            azure_devops::azure_devops_repo,
            azure_devops::azure_devops_list_work_items,
            azure_devops::azure_devops_list_todos,
            azure_devops::azure_devops_work_item_details,
            azure_devops::azure_devops_work_item_thread,
            azure_devops::azure_devops_work_item_comment,
            azure_devops::azure_devops_mr_diff,
            linear::linear_status,
            linear::linear_set_token,
            linear::linear_list_teams,
            linear::linear_list_issues,
            linear::linear_issue_details,
            linear::linear_issue_thread,
            linear::linear_issue_comment,
            jira::jira_status,
            jira::jira_set_config,
            jira::jira_list_projects,
            jira::jira_list_issues,
            jira::jira_issue_details,
            jira::jira_issue_thread,
            jira::jira_issue_comment,
            link_preview::fetch_link_preview,
            fs::git_branches,
            fs::git_checkout,
            fs::git_create_branch,
            fs::git_stash,
            worktrees::git_worktrees,
            worktrees::git_worktree_create,
            worktrees::git_orchestration_worktree_create,
            worktrees::git_worktree_rename_branch,
            worktrees::git_worktree_check_remove,
            worktrees::git_worktree_remove,
            worktrees::git_worktrees_prune,
            worktrees::git_orchestration_worktree_remove,
            worktrees::git_orchestration_branch_remove,
            fs::create_path,
            fs::rename_path,
            fs::delete_path,
            fs::copy_path,
            fs::move_path,
            fs::reveal_path,
            pasteboard::clipboard_file_paths,
            pasteboard::clipboard_image,
            pasteboard::copy_file_to_clipboard,
            pasteboard::copy_image_to_clipboard,
            pasteboard::copy_text_to_clipboard,
            fs::clone_repo,
            fs::read_file_preview,
            fs::stat_files,
            fs::inspect_paths,
            fs::read_file_base64,
            fs::read_project_preview,
            fs::read_binary_file,
            fs::read_project_image,
            fs::allow_video_stream,
            fs::write_attachment,
            fs::save_generated_image,
            fs::delete_generated_images,
            fs::read_text_file,
            fs::mobile_list_dir,
            fs::mobile_read_text_file,
            fs::omp_session_interjections,
            fs::omp_active_assistant_texts,
            fs::claude_shell_commands,
            fs::write_text_file,
            skills::list_skills,
            search::search_project,
            search::cancel_project_search,
            hooks::hooks_config_load,
            hooks::hooks_config_save,
            hooks::hooks_run,
            cursor_store::cursor_tool_calls,
            cursor_store::cursor_subagent_runs,
            harness::harness_resolve_cursor,
            harness::harness_resolve_codex,
            harness::harness_resolve_opencode,
            harness::harness_resolve_configured,
            harness::harness_runtime_binary_paths,
            harness::harness_resolve_claude,
            harness::claude_mcp_list,
            mcp::mcp_discover,
            mcp::mcp_add,
            harness::claude_mcp_add,
            harness::claude_mcp_remove,
            harness::mcp_provider_login,
            harness::harness_resolve_omp,
            harness::harness_resolve_pi,
            harness::harness_resolve_fx,
            harness::harness_resolve_grok,
            harness::harness_resolve_hermes,
            harness::harness_resolve_devin,
            harness::harness_resolve_antigravity,
            harness::harness_resolve_kimi,
            harness::harness_resolve_commandcode,
            harness::harness_resolve_minimax,
            harness::harness_resolve_alysis,
            harness::harness_resolve_stepcode,
            harness::harness_resolve_codebuddy,
            harness::harness_probe_dir,
            harness::harness_free_port,
            harness::harness_spawn,
            codex_vibe_store::codex_vibe_store_prepare,
            codex_vibe_store::codex_vibe_store_copy,
            codex_vibe_store::codex_vibe_store_restore_agent_state,
            provider_session_transfer::provider_session_transfer,
            provider_import::provider_import_catalog,
            provider_import::provider_import_apply,
            harness::harness_write,
            harness::harness_kill,
            harness::harness_kill_all,
            harness::harness_http,
            local_prompt::enhance_prompt_locally,
            local_prompt::local_prompt_available,
            harness::harness_sse_open,
            harness::harness_sse_close,
            harness::harness_exec,
            harness_updates::harness_latest_version,
            harness_updates::harness_update_check_claim,
            harness_updates::harness_update,
            feedback::feedback_submit,
            feedback::feedback_attachment_upload,
            feedback::feedback_replies,
            feedback_inbox::feedback_inbox_load,
            feedback_inbox::feedback_inbox_remember,
            feedback_inbox::feedback_inbox_mark_seen,
            observability::consent_record,
            remote_notice::remote_notice_fetch,
            crash_report::crash_report_enabled,
            crash_report::crash_report_take,
            telemetry::telemetry_available,
            telemetry::consent::telemetry_sync_identity,
            telemetry::consent::analytics_enabled,
            telemetry::consent::analytics_set_enabled,
            telemetry::consent::analytics_identity,
            telemetry::consent::crash_consent_set_enabled,
            telemetry::consent::diagnostics_consent_set_enabled,
            telemetry::consent::cost_consent_set_enabled,
            telemetry::consent::telemetry_status,
            telemetry::consent::telemetry_device,
            telemetry::telemetry_take_native_panic,
            telemetry::telemetry_take_unclean_exit,
            diagnostics::diagnostics_record,
            diagnostics::diagnostics_export,
            telemetry::telemetry_send,
            telemetry::telemetry_delete,
            harness::provider_account_remove,
            harness::provider_shims_sync,
            harness::provider_auth_status,
            harness::provider_plugins_list,
            account_identity::provider_account_identity,
            pi_usage::fetch_pi_usage,
            fx_credits::fetch_fx_credits,
            hermes_usage::fetch_hermes_usage,
            user_profile::user_profile,
            usage::usage_query_heatmap,
            usage::usage_query_breakdown,
            usage::usage_query_top,
            usage::usage_query_models,
            usage::usage_query_model_series,
            usage::usage_query_turns,
            usage::usage_backfill_status,
            usage::usage_clear_history,
            quota_history::quota_record_snapshots,
            quota_history::quota_query_series,
            rate_limits::fetch_claude_usage,
            rate_limits::fetch_opencode_go_usage,
            devin_usage::fetch_devin_usage,
            cursor_admin::cursor_admin_status,
            cursor_admin::cursor_admin_connect,
            cursor_admin::cursor_admin_disconnect,
            cursor_admin::fetch_cursor_team_spend,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_status,
            pty::pty_kill,
            pty::pty_kill_all,
            pty::pty_detach,
            pty::pty_saved_running,
            pty::pty_stop_saved,
            session_store::session_upsert,
            session_store::session_list_by_project,
            session_store::session_list_general,
            session_store::session_rebase_project,
            session_store::project_relocate,
            session_store::session_list_linked,
            session_store::session_search,
            session_store::cancel_session_search,
            session_store::session_get,
            session_store::session_get_many,
            session_store::session_is_deleted,
            session_store::session_tool_detail,
            vibe_transcript::vibe_session_get,
            vibe_transcript::vibe_session_page,
            vibe_transcript::vibe_session_upsert,
            vibe_transcript::vibe_session_find,
            session_store::session_delete,
            session_store::session_set_archived,
            session_store::session_set_pinned,
            session_store::session_set_linked_work_item,
            session_store::session_set_in_flight,
            session_store::session_list_in_flight,
            session_store::session_take_in_flight,
            session_store::workspace_set_snapshot,
            session_store::workspace_get_snapshot,
            notes::notes_list,
            notes::notes_get,
            notes::notes_upsert,
            session_goal::session_goal_get,
            session_goal::session_goal_set,
            session_goal::session_goal_set_paused,
            session_goal::session_goal_signal,
            session_goal::session_goal_clear,
            session_notes::session_notes_get,
            session_notes::session_notes_set,
            pinned_messages::pinned_messages_list,
            pinned_messages::pinned_messages_add,
            pinned_messages::pinned_messages_remove,
            pinned_messages::pinned_messages_set_done,
            pinned_messages::pinned_messages_set_label,
            todos::todos_list,
            todos::todos_create,
            todos::todos_update,
            todos::todos_delete,
            keep_awake::keep_awake_set,
            artifacts::prepare_file_preview,
            artifacts::artifacts_list,
            artifacts::artifacts_get,
            artifacts::artifacts_upsert,
            artifacts::artifacts_delete,
            #[cfg(canvas_feature)]
            canvas::canvas_list,
            #[cfg(canvas_feature)]
            canvas::canvas_get,
            #[cfg(canvas_feature)]
            canvas::canvas_create,
            #[cfg(canvas_feature)]
            canvas::canvas_create_folder,
            #[cfg(canvas_feature)]
            canvas::canvas_update,
            #[cfg(canvas_feature)]
            canvas::canvas_delete,
            #[cfg(canvas_feature)]
            canvas::canvas_set_variables,
            #[cfg(canvas_feature)]
            canvas::canvas_duplicate,
            #[cfg(canvas_feature)]
            canvas::canvas_change_pages,
            #[cfg(canvas_feature)]
            canvas::canvas_bind_chat,
            #[cfg(canvas_feature)]
            canvas::canvas_layout,
            #[cfg(canvas_feature)]
            canvas::canvas_put_frame,
            #[cfg(canvas_feature)]
            canvas::canvas_edit_layers,
            #[cfg(canvas_feature)]
            canvas::canvas_read_code,
            #[cfg(canvas_feature)]
            canvas::canvas_export_to_workspace,
            #[cfg(canvas_feature)]
            canvas::canvas_restore_frames,
            #[cfg(canvas_feature)]
            canvas::canvas_change_comments,
            #[cfg(canvas_feature)]
            canvas::canvas_import_image,
            #[cfg(canvas_feature)]
            canvas::canvas_font_catalog,
            #[cfg(canvas_feature)]
            canvas::canvas_add_font,
            #[cfg(canvas_feature)]
            canvas::canvas_get_asset,
            #[cfg(canvas_feature)]
            canvas::canvas_copy_assets,
            #[cfg(canvas_feature)]
            canvas::canvas_turn_activity,
            #[cfg(canvas_feature)]
            canvas::canvas_turn_visual,
            #[cfg(canvas_feature)]
            canvas::canvas_restore_turn,
            #[cfg(canvas_feature)]
            canvas::canvas_submit_render,
            #[cfg(canvas_feature)]
            canvas::canvas_render_worker_ready,
            #[cfg(canvas_feature)]
            canvas::canvas_set_chat_selection,
            #[cfg(canvas_feature)]
            canvas_bridge::canvas_studio_record,
            #[cfg(canvas_feature)]
            canvas_bridge::canvas_run_app,
            #[cfg(canvas_feature)]
            canvas_bridge::canvas_review_mode,
            #[cfg(canvas_feature)]
            canvas_bridge::canvas_decide,
            #[cfg(canvas_feature)]
            canvas_bridge::canvas_capture_local,
            #[cfg(canvas_feature)]
            canvas_bridge::canvas_preview_markup,
            #[cfg(canvas_feature)]
            canvas_bridge::canvas_preview_edits,
            #[cfg(canvas_feature)]
            canvas_bridge::canvas_review_frame,
            #[cfg(canvas_feature)]
            canvas_bridge::canvas_pause_writes,
            #[cfg(canvas_feature)]
            canvas_bridge::canvas_bridge_start,
            #[cfg(canvas_feature)]
            canvas_bridge::canvas_bridge_stop,
            #[cfg(canvas_feature)]
            canvas_bridge::canvas_mcp_server,
            #[cfg(canvas_feature)]
            canvas_bridge::canvas_register_session,
            #[cfg(canvas_feature)]
            canvas_bridge::canvas_set_qa_strict,
            notes::notes_delete,
            notes::notes_save_image,
            notes::notes_image_path,
            library::library_list,
            library::library_search,
            library::library_cancel_search,
            library::library_mkdir,
            library::library_rename,
            library::library_delete,
            library::library_write,
            library::library_read,
            library::library_history,
            library::library_restore,
            library::library_status,
            library::library_set_remote,
            library::library_push,
            vibe::vibe_load,
            vibe::vibe_read,
            vibe::vibe_save,
            teammates::teammates_snapshot,
            teammates::teammates_ensure_main,
            teammates::teammates_import_legacy,
            teammates::teammates_create,
            teammates::teammates_create_many,
            teammates::teammates_update,
            teammates::teammates_remove,
            teammates::teammates_update_settings,
            teammates::teammates_react,
            teammates::teammates_mark_read,
            teammates::teammates_set_status,
            teammates::teammates_matching_rule,
            teammates::teammates_session_owner,
            teammates::teammates_register_pending_command,
            teammates::teammates_clear_pending_command,
            teammates::teammates_add_rule,
            teammates::teammates_remove_rule,
            teammates::teammates_upsert_delegation,
            teammates::teammates_upsert_task,
            teammates::teammates_upsert_card,
            teammates::teammates_save_watch,
            teammates::teammates_delete_watch,
            teammates::teammates_memory_cursor,
            teammates::teammates_advance_memory_cursor,
            teammates::teammates_write_memory,
            teammates::teammates_read_shared_memory,
            teammates::teammates_write_shared_memory,
            teammates::teammates_enqueue_outbox,
            teammates::teammates_claim_outbox,
            teammates::teammates_complete_outbox,
            teammates::teammates_release_outbox,
            teammates::teammates_renew_outbox,
            teammates::teammates_stop_all,
            teammates::teammates_card_action,
            teammates::teammates_delegation_start,
            teammates::teammates_create_delegation,
            teammates::teammates_transfer_task,
            teammates::teammates_create_task,
            teammates::teammates_create_tasks,
            teammates::teammates_resolve_pending_command,
            teammates::teammates_project_notes,
            teammates::teammates_resolve_owner,
            teammates::teammates_suggest_drafts,
            teammates::teammates_scan_project,
            teammates_git::teammates_workspace_git_info,
            teammates::teammates_apply_memory_capture,
            teammates::teammates_finish_habit,
            teammates::teammates_record_heartbeat_outcome,
            teammates_git::teammates_merge_proof,
            teammates_git::teammates_merge,
            teammates_git::teammates_update_branch,
            teammates_git::teammates_apply_local,
            teammates_diff::teammates_task_diff_summary,
            teammates_diff::teammates_task_file_diff,
            teammates_diff::teammates_clean_task_worktree,
            teammates_budget::teammates_record_usage,
            teammates_budget::teammates_usage_summary,
            teammates_budget::teammates_set_budget,
            teammates_budget::teammates_get_capabilities,
            teammates_budget::teammates_set_capabilities,
            teammates_packs::teammates_export_pack,
            teammates_packs::teammates_parse_pack,
            teammates_warroom::teammates_warroom_list,
            teammates_warroom::teammates_warroom_post,
            teammates_pins::teammates_pins_list,
            teammates_pins::teammates_pins_toggle,
            teammates_pins::teammates_pins_remove,
            teammates_threads::teammates_threads_list,
            teammates_threads::teammates_threads_create,
            teammates_threads::teammates_threads_rename,
            teammates_threads::teammates_threads_reorder,
            teammates_threads::teammates_threads_archive,
            teammates_threads::teammates_threads_set_model,
            teammates_channels::teammates_channels_list,
            teammates_channels::teammates_channels_save,
            teammates_channels::teammates_channels_archive,
            teammates_channels::teammates_resource_lock_holders,
            dynamic_island::dynamic_island_push_state,
            dynamic_island::dynamic_island_get_state,
            dynamic_island::dynamic_island_notch,
            dynamic_island::dynamic_island_set_interactive,
            dynamic_island::dynamic_island_action,
            agent_dock::agent_dock_set_config,
            agent_dock::agent_dock_set_interactive,
            agent_dock::agent_dock_action,
            agent_dock::crew_open_detached_window,
            screen_ask::screen_ask_open,
            screen_ask::screen_ask_dismiss,
            screen_ask::screen_ask_snapshot,
            screen_ask::screen_ask_submit,
            screen_ask::screen_ask_get_shortcut,
            screen_ask::screen_ask_set_shortcut,
            crew_reliability::crew_set_keep_awake,
            crew_reliability::crew_set_watches_paused,
            crew_reliability::crew_set_quit_guard,
            crew_reliability::crew_set_launch_at_login,
            crew_reliability::crew_get_reliability_state,
            crew_reliability::crew_cancel_quit,
            crew_reliability::crew_confirm_quit,
            theme_palettes::theme_palettes_list,
            theme_palettes::theme_palettes_dir_path,
            theme_palettes::theme_palettes_open_dir,
            theme_palettes::theme_palettes_create_example,
            theme_palettes::theme_palettes_watch_start,
            theme_palettes::theme_palettes_watch_stop,
            teammates_trace::teammates_trace_record,
            teammates_trace::teammates_trace_list,
            provider_runtime::provider_runtime_probe,
            provider_runtime::provider_runtime_check_updates,
            provider_runtime::provider_runtime_install,
            provider_runtime::provider_runtime_detect_local_servers,
            teammates_followups::teammates_followups_list,
            teammates_followups::teammates_followups_upsert,
            teammates_followups::teammates_followups_snooze,
            teammates_followups::teammates_followups_set_status,
            teammates_browser::teammates_browser_profiles_list,
            teammates_browser::teammates_browser_profile_create,
            teammates_browser::teammates_browser_profile_delete,
            teammates_browser::teammates_browser_profile_assign,
            teammates_browser::teammates_browser_teach_save,
            teammates_browser::teammates_browser_teach_list,
            teammates_browser::teammates_browser_teach_delete,
            teammates_browser::crew_browser_pip_capture,
            teammates_browser::crew_browser_pip_cleanup,
            teammates_mcp_acl::teammates_mcp_acl_list,
            teammates_mcp_acl::teammates_mcp_acl_set,
            teammates_mcp_enforce::teammates_mcp_enforcement_info,
            crew_local_api::crew_local_api_status,
            crew_local_api::crew_local_api_get_token,
            crew_local_api::crew_local_api_configure,
            crew_bridges::crew_bridges_list,
            crew_bridges::crew_bridges_save,
            crew_bridges::crew_bridges_send_test,
            crew_bridges::crew_bridges_notify_event,
            crew_bridges::crew_bridges_send_task,
            teammates_tables::teammates_tables_list,
            teammates_tables::teammates_tables_upsert,
            teammates_tables::teammates_tables_rows_list,
            teammates_tables::teammates_tables_row_upsert,
            teammates_tables::teammates_tables_row_delete,
            teammates_tables::teammates_dashboards_list,
            teammates_tables::teammates_dashboards_save,
            teammates_tables::teammates_dashboards_delete,
            teammates_tables::teammates_library_prune_old,
            teammates_tables::teammates_library_storage_summary,
            teammates::teammates_record_watch_outcome,
            teammates_supervisor::teammates_report_session_activity,
            teammates_supervisor::teammates_test_watch,
            chat_workspace::chat_workspace,
            checkpoint::session_checkpoint_ensure,
            checkpoint::session_checkpoint_begin_turn,
            checkpoint::session_checkpoint_finish_turn,
            checkpoint::session_checkpoint_prepare,
            checkpoint::session_checkpoint_capture,
            checkpoint::session_checkpoint_status,
            checkpoint::session_checkpoint_apply,
            checkpoint::session_checkpoint_cleanup_safe,
            checkpoint::session_checkpoint_forget,
            checkpoint::session_checkpoint_file_diff,
            checkpoint::session_checkpoint_undo,
            checkpoint::session_checkpoint_keep,
            set_traffic_lights_visible,
            set_dock_badge,
            set_trackpad_zoom_enabled,
            #[cfg(target_os = "macos")]
            menu::keybindings_set_overrides,
            menu::teammates_popup_context_menu,
            menu::crew_menu_set_labels,
            #[cfg(target_os = "macos")]
            menu::autosave_set_enabled,
            open_new_window,
            window::hide_window,
            window::destroy_window,
            window::quit_poll_reply,
            window::quit_decision,
            window::quit_ready,
            #[cfg(target_os = "macos")]
            quick_composer::quick_composer_set_enabled,
            #[cfg(target_os = "macos")]
            quick_composer::quick_composer_prepare,
            #[cfg(target_os = "macos")]
            quick_composer::quick_composer_fit,
            #[cfg(target_os = "macos")]
            quick_composer::quick_composer_submit,
            #[cfg(target_os = "macos")]
            quick_composer::quick_composer_take,
            #[cfg(target_os = "macos")]
            quick_composer::quick_composer_ack,
            #[cfg(target_os = "macos")]
            quick_composer::screenshots::quick_composer_release_capture,
            #[cfg(target_os = "macos")]
            quick_composer::quick_composer_capture,
            #[cfg(target_os = "macos")]
            quick_composer::workspace_screenshot_capture,
            #[cfg(target_os = "macos")]
            quick_composer::quick_composer_stage_adopt,
            #[cfg(target_os = "macos")]
            quick_composer::quick_composer_take_adopt,
            #[cfg(target_os = "macos")]
            quick_composer::quick_composer_open,
            #[cfg(target_os = "macos")]
            appsnap::appsnap_status,
            #[cfg(target_os = "macos")]
            appsnap::appsnap_request_screen_recording,
            #[cfg(target_os = "macos")]
            appsnap::appsnap_request_microphone,
            #[cfg(target_os = "macos")]
            appsnap::appsnap_open_permission_settings,
            #[cfg(target_os = "macos")]
            appsnap::appsnap_list_windows,
            #[cfg(target_os = "macos")]
            appsnap::appsnap_capture_current,
            #[cfg(target_os = "macos")]
            appsnap::appsnap_capture_window,
            #[cfg(target_os = "macos")]
            appsnap::appsnap_set_enabled,
            #[cfg(target_os = "macos")]
            quick_composer::git_popup::quick_git_open,
            #[cfg(target_os = "macos")]
            quick_composer::git_popup::quick_git_state,
            #[cfg(target_os = "macos")]
            quick_composer::git_popup::quick_git_fit,
            #[cfg(target_os = "macos")]
            quick_composer::git_popup::quick_git_complete,
            #[cfg(target_os = "macos")]
            quick_composer::git_popup::quick_composer_dismiss,
            #[cfg(target_os = "macos")]
            vibe_chat::ui_ready,
            #[cfg(target_os = "macos")]
            vibe_chat::vibe_chat_sync,
            #[cfg(target_os = "macos")]
            vibe_chat::vibe_chat_publish,
            #[cfg(target_os = "macos")]
            vibe_chat::vibe_chat_state,
            #[cfg(target_os = "macos")]
            vibe_chat::vibe_chat_ready,
            #[cfg(target_os = "macos")]
            vibe_chat::vibe_chat_action,
            #[cfg(target_os = "macos")]
            vibe_chat::vibe_chat_take,
            #[cfg(target_os = "macos")]
            vibe_chat::vibe_chat_accept,
            #[cfg(target_os = "macos")]
            vibe_chat::vibe_chat_reply,
            #[cfg(target_os = "macos")]
            vibe_chat::vibe_chat_keep_alive,
            #[cfg(target_os = "macos")]
            vibe_chat::vibe_chat_switch,
            #[cfg(target_os = "macos")]
            vibe_chat::vibe_menu_bar_set_visible,
            window_transfer::stage_window_transfer,
            window_transfer::take_window_transfer,
            theme_library::list_themes,
            theme_library::change_theme,
            theme_library::theme_scratch_dir,
            chat_background::save_chat_background,
            resources::resource_usage,
            resources::resource_processes,
            resources::resource_stop_tool,
            chat_background::remove_chat_background,
            chat_background::save_project_chat_background,
            chat_background::remove_project_chat_background,
            project_logo::save_project_logo,
            project_logo::remove_project_logo,
            project_logo::forget_logo_file,
        ])
        .build(context)
        .expect("error while building VibeGrid");

    app.run(|handle, event| match event {
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Opened { urls } => {
            for url in urls {
                let raw = url.as_str();
                if raw.starts_with("vibegrid://crew/") {
                    let _ = window::show_hidden_or_open_new(handle);
                    if let Some(target) = window::primary_workspace_window(handle) {
                        let _ = tauri::Emitter::emit_to(
                            handle,
                            target.label(),
                            "crew_deep_link",
                            serde_json::json!({ "url": raw }),
                        );
                    }
                }
            }
        }
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => {
            if !window::workspace_windows(handle)
                .iter()
                .any(|window| window.is_visible().unwrap_or(false))
            {
                let _ = window::show_hidden_or_open_new(handle);
            }
        }
        tauri::RunEvent::Ready => {
            #[cfg(target_os = "macos")]
            {
                macos::request_badge_authorization();
                notifications::install_delegate(handle);
                #[cfg(debug_assertions)]
                macos::prefer_bundle_dock_icon();
            }
            window::ensure_launch_window_visible(handle);
        }
        tauri::RunEvent::WindowEvent {
            label,
            event:
                tauri::WindowEvent::Moved(_)
                | tauri::WindowEvent::ScaleFactorChanged { .. }
                | tauri::WindowEvent::Focused(true),
            ..
        } if window::is_workspace_window(&label) => dynamic_island::workspace_moved(handle, &label),
        tauri::RunEvent::WindowEvent {
            label,
            event: tauri::WindowEvent::Destroyed,
            ..
        } => {
            let _ = handle
                .state::<keep_awake::KeepAwakeState>()
                .apply(&label, false);
            window::forget_quit_window(handle, &label);
            dynamic_island::window_closed(handle, &label);
            let other_window = window::workspace_windows(handle)
                .iter()
                .any(|window| window.label() != label);
            control::window_closed(handle, &label);
            mobile::commands::window_closed(handle, &label);
            #[cfg(target_os = "macos")]
            vibe_chat::window_closed(handle, &label);
            if !other_window {
                reap_harness_children(handle);
            }
        }
        tauri::RunEvent::ExitRequested { api, code, .. } => {
            if window::allow_exit() {
                return;
            }
            api.prevent_exit();
            if !should_request_quit(code) {
                return;
            }
            window::request_quit(handle);
        }
        tauri::RunEvent::Exit => {
            mobile::commands::shutdown(handle);
            handle.state::<remote::RemoteConnections>().shutdown();
            if let Some(bridges) = handle.try_state::<crew_bridges::CrewBridgesState>() {
                bridges.shutdown();
            }
            if let Some(downloads) = handle.try_state::<browser::download::DownloadHost>() {
                downloads.close_all(handle);
            }
            if let Some(webviews) = handle.try_state::<browser::BrowserWebviews>() {
                webviews.close_all();
            }
            if let Some(popups) = handle.try_state::<browser::popup::PopupHost>() {
                popups.close_all();
            }
            if let Some(vault) = handle.try_state::<browser_vault::commands::VaultHost>() {
                vault.dispose();
            }
            if let Some(host) = handle.try_state::<browser::BrowserHost>() {
                browser::mcp::remove_all_instructions(&host);
                browser::mcp::remove_all_configs(&host);
                host.clear_rendezvous();
            }
            #[cfg(canvas_feature)]
            canvas_bridge::shutdown(handle);
            reap_harness_children(handle);
            telemetry::mark_process_clean_exit(handle);
        }
        _ => {}
    });
}

fn reap_harness_children(handle: &tauri::AppHandle) {
    if let Some(host) = handle.try_state::<harness::HarnessHost>() {
        host.kill_all();
    }
    if let Some(host) = handle.try_state::<pty::PtyHost>() {
        host.kill_all();
    }
}

#[cfg(test)]
mod tests {
    use super::should_request_quit;

    #[test]
    fn explicit_exit_requests_quit() {
        assert!(should_request_quit(Some(0)));
    }

    #[cfg(any(target_os = "linux", target_os = "windows"))]
    #[test]
    fn last_window_close_requests_quit_without_dock() {
        assert!(should_request_quit(None));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn last_window_close_stays_alive_with_dock() {
        assert!(!should_request_quit(None));
    }
}
