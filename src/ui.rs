use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::os::unix::net::UnixListener;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use eframe::egui::{
    self, Align, Color32, ColorImage, CornerRadius, FontData, FontDefinitions, FontFamily, Frame,
    Id, Key, Layout, Margin, Modifiers, Pos2, Rect, ScrollArea, Sense, Stroke, StrokeKind,
    TextEdit, TextureHandle, TextureOptions, Vec2, ViewportCommand,
};

use crate::db::{Clip, SaveBoardDb};
use crate::icons::{
    draw_clipboard_icon, draw_close_icon, draw_pin_icon, draw_search_icon, draw_trash_icon,
};
use crate::paths::{data_dir, ui_sock};
use crate::watcher::write_clip_to_system;

const WIN_WIDTH: f32 = 360.0;
const WIN_HEIGHT: f32 = 450.0;

fn load_system_fonts(ctx: &egui::Context) {
    let candidates = [
        "/usr/share/fonts/inter/Inter-Regular.ttf",
        "/usr/share/fonts/adwaita-sans-fonts/AdwaitaSans-Regular.ttf",
        "/usr/share/fonts/cantarell/Cantarell-Regular.otf",
        "/usr/share/fonts/google-noto/NotoSans-Regular.ttf",
        "/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf",
    ];
    let mono_candidates = [
        "/usr/share/fonts/jetbrains-mono-fonts/JetBrainsMono-Regular.ttf",
        "/usr/share/fonts/adwaita-mono-fonts/AdwaitaMono-Regular.ttf",
        "/usr/share/fonts/dejavu-sans-mono-fonts/DejaVuSansMono.ttf",
    ];

    let mut fonts = FontDefinitions::default();
    for path in candidates {
        if Path::new(path).exists() {
            if let Ok(bytes) = fs::read(path) {
                fonts
                    .font_data
                    .insert("sys_sans".to_owned(), Arc::new(FontData::from_owned(bytes)));
                fonts
                    .families
                    .entry(FontFamily::Proportional)
                    .or_default()
                    .insert(0, "sys_sans".to_owned());
                break;
            }
        }
    }
    for path in mono_candidates {
        if Path::new(path).exists() {
            if let Ok(bytes) = fs::read(path) {
                fonts
                    .font_data
                    .insert("sys_mono".to_owned(), Arc::new(FontData::from_owned(bytes)));
                fonts
                    .families
                    .entry(FontFamily::Monospace)
                    .or_default()
                    .insert(0, "sys_mono".to_owned());
                break;
            }
        }
    }
    ctx.set_fonts(fonts);
}

fn configure_style(ctx: &egui::Context) {
    let mut visuals = egui::Visuals::dark();
    visuals.window_fill = Color32::TRANSPARENT;
    visuals.panel_fill = Color32::TRANSPARENT;
    visuals.override_text_color = Some(Color32::from_rgb(240, 241, 245));
    visuals.selection.bg_fill = Color32::from_rgba_unmultiplied(99, 102, 241, 100);
    visuals.widgets.noninteractive.bg_fill = Color32::TRANSPARENT;
    visuals.widgets.inactive.bg_fill = Color32::from_rgba_unmultiplied(255, 255, 255, 14);
    visuals.widgets.hovered.bg_fill = Color32::from_rgba_unmultiplied(255, 255, 255, 28);
    visuals.widgets.active.bg_fill = Color32::from_rgba_unmultiplied(99, 102, 241, 70);
    ctx.set_visuals(visuals);

    let mut style = (*ctx.style()).clone();
    style.spacing.scroll = egui::style::ScrollStyle {
        floating: true,
        bar_width: 5.0,
        handle_min_length: 24.0,
        bar_inner_margin: 2.0,
        bar_outer_margin: 2.0,
        floating_width: 4.0,
        floating_allocated_width: 0.0,
        foreground_color: false,
        dormant_background_opacity: 0.0,
        active_background_opacity: 0.0,
        interact_background_opacity: 0.0,
        dormant_handle_opacity: 0.25,
        active_handle_opacity: 0.55,
        interact_handle_opacity: 0.85,
    };
    ctx.set_style(style);
}

fn truncate_lines(text: &str, max_lines: usize, max_chars: usize) -> String {
    let trimmed = text.trim();
    let mut out = String::new();
    let mut line_count = 0usize;
    let mut char_count = 0usize;
    let mut truncated = false;

    for (idx, line) in trimmed.lines().enumerate() {
        if idx >= max_lines {
            truncated = true;
            break;
        }
        if idx > 0 {
            out.push('\n');
            char_count += 1;
        }
        line_count += 1;
        for ch in line.chars() {
            if char_count >= max_chars {
                truncated = true;
                break;
            }
            out.push(ch);
            char_count += 1;
        }
        if truncated {
            break;
        }
    }

    if truncated && line_count > 0 {
        while out.ends_with(char::is_whitespace) {
            out.pop();
        }
        out.push('…');
    }
    out
}

struct SaveBoardApp {
    db: SaveBoardDb,
    clips: Vec<Clip>,
    search: String,
    last_search: String,
    active_index: usize,
    scroll_to_active: bool,
    textures: HashMap<i64, TextureHandle>,
    failed_thumbs: HashMap<i64, bool>,
    should_close: Arc<AtomicBool>,
    opened_at: Instant,
    ever_focused: bool,
    last_db_check: Instant,
    last_db_ts: i64,
    first_frame: bool,
}

impl SaveBoardApp {
    fn new(cc: &eframe::CreationContext<'_>, should_close: Arc<AtomicBool>) -> Self {
        load_system_fonts(&cc.egui_ctx);
        configure_style(&cc.egui_ctx);

        let db = SaveBoardDb::open(data_dir()).expect("Failed to open SaveBoard SQLite database");
        let clips = db.get_clips("", 200).unwrap_or_default();
        let last_db_ts = db.latest_timestamp();

        Self {
            db,
            clips,
            search: String::new(),
            last_search: String::new(),
            active_index: 0,
            scroll_to_active: false,
            textures: HashMap::new(),
            failed_thumbs: HashMap::new(),
            should_close,
            opened_at: Instant::now(),
            ever_focused: false,
            last_db_check: Instant::now(),
            last_db_ts,
            first_frame: true,
        }
    }

    fn reload_clips(&mut self) {
        self.clips = self.db.get_clips(&self.search, 200).unwrap_or_default();
        self.last_db_ts = self.db.latest_timestamp();
        if self.clips.is_empty() {
            self.active_index = 0;
        } else if self.active_index >= self.clips.len() {
            self.active_index = self.clips.len() - 1;
        }
    }

    fn get_or_load_thumb(&mut self, ctx: &egui::Context, clip: &Clip) -> Option<TextureHandle> {
        if let Some(tex) = self.textures.get(&clip.id) {
            return Some(tex.clone());
        }
        if self.failed_thumbs.contains_key(&clip.id) {
            return None;
        }
        let path = self.db.thumb_path(clip)?;
        let Ok(bytes) = fs::read(path) else {
            self.failed_thumbs.insert(clip.id, true);
            return None;
        };
        let Ok(img) = image::load_from_memory(&bytes) else {
            self.failed_thumbs.insert(clip.id, true);
            return None;
        };
        let rgba = img.to_rgba8();
        let size = [rgba.width() as usize, rgba.height() as usize];
        let color_img = ColorImage::from_rgba_unmultiplied(size, rgba.as_raw());
        let tex = ctx.load_texture(
            format!("clip_thumb_{}", clip.id),
            color_img,
            TextureOptions::LINEAR,
        );
        self.textures.insert(clip.id, tex.clone());
        Some(tex)
    }

    fn copy_and_exit(&self, ctx: &egui::Context, clip: &Clip) {
        if write_clip_to_system(&self.db, clip) {
            let _ = self.db.mark_copied(clip.id);
        }
        self.should_close.store(true, Ordering::SeqCst);
        ctx.send_viewport_cmd(ViewportCommand::Close);
    }
}

impl eframe::App for SaveBoardApp {
    fn clear_color(&self, _visuals: &egui::Visuals) -> [f32; 4] {
        [0.0, 0.0, 0.0, 0.0]
    }

    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        if self.should_close.load(Ordering::Relaxed) {
            ctx.send_viewport_cmd(ViewportCommand::Close);
            return;
        }

        // Auto-dismiss when clicking outside the popup (after Wayland focus settle)
        let focused = ctx.input(|i| i.focused);
        if focused {
            self.ever_focused = true;
        } else if self.ever_focused && self.opened_at.elapsed() > Duration::from_millis(320) {
            self.should_close.store(true, Ordering::SeqCst);
            ctx.send_viewport_cmd(ViewportCommand::Close);
            return;
        }

        // Poll SQLite lightly while open to reflect any fresh copies
        if self.last_db_check.elapsed() > Duration::from_millis(400) {
            self.last_db_check = Instant::now();
            let ts = self.db.latest_timestamp();
            if ts != self.last_db_ts {
                self.reload_clips();
            }
        }
        ctx.request_repaint_after(Duration::from_millis(450));

        // Keyboard navigation
        let mut trigger_copy = false;
        let mut trigger_escape = false;
        ctx.input(|i| {
            if i.key_pressed(Key::Escape) {
                trigger_escape = true;
            }
            if i.key_pressed(Key::ArrowDown)
                || (i.modifiers.matches_logically(Modifiers::CTRL) && i.key_pressed(Key::J))
            {
                if !self.clips.is_empty() && self.active_index + 1 < self.clips.len() {
                    self.active_index += 1;
                    self.scroll_to_active = true;
                }
            }
            if i.key_pressed(Key::ArrowUp)
                || (i.modifiers.matches_logically(Modifiers::CTRL) && i.key_pressed(Key::K))
            {
                if self.active_index > 0 {
                    self.active_index -= 1;
                    self.scroll_to_active = true;
                }
            }
            if i.key_pressed(Key::Enter) && !self.clips.is_empty() {
                trigger_copy = true;
            }
        });

        if trigger_escape {
            if !self.search.trim().is_empty() {
                self.search.clear();
                self.last_search.clear();
                self.reload_clips();
            } else {
                self.should_close.store(true, Ordering::SeqCst);
                ctx.send_viewport_cmd(ViewportCommand::Close);
                return;
            }
        }

        if trigger_copy {
            if let Some(clip) = self.clips.get(self.active_index).cloned() {
                self.copy_and_exit(ctx, &clip);
                return;
            }
        }

        let search_id = Id::new("saveboard_search");

        // Outer transparent margin + Windows 11 dark glass card shell
        egui::CentralPanel::default()
            .frame(Frame::NONE.inner_margin(Margin::same(5)))
            .show(ctx, |ui| {
                let shell_frame = Frame::NONE
                    .fill(Color32::from_rgba_unmultiplied(24, 25, 32, 244))
                    .stroke(Stroke::new(
                        1.0_f32,
                        Color32::from_rgba_unmultiplied(255, 255, 255, 28),
                    ))
                    .corner_radius(CornerRadius::same(14))
                    .inner_margin(Margin::symmetric(12, 10));

                shell_frame.show(ui, |ui| {
                    ui.set_min_size(ui.available_size());

                    // --- Header (draggable) ---
                    let header_resp = ui
                        .horizontal(|ui| {
                            let (icon_rect, _) =
                                ui.allocate_exact_size(Vec2::splat(16.0), Sense::hover());
                            draw_clipboard_icon(
                                ui.painter(),
                                icon_rect,
                                Color32::from_rgb(129, 140, 248),
                            );
                            ui.add_space(2.0);
                            ui.label(
                                egui::RichText::new("Clipboard")
                                    .size(13.5)
                                    .strong()
                                    .color(Color32::WHITE),
                            );

                            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                // Close button
                                let (close_rect, close_resp) =
                                    ui.allocate_exact_size(Vec2::splat(22.0), Sense::click());
                                if close_resp.hovered() {
                                    ui.painter().rect_filled(
                                        close_rect,
                                        CornerRadius::same(6),
                                        Color32::from_rgba_unmultiplied(255, 255, 255, 26),
                                    );
                                }
                                draw_close_icon(
                                    ui.painter(),
                                    close_rect,
                                    if close_resp.hovered() {
                                        Color32::WHITE
                                    } else {
                                        Color32::from_rgb(161, 161, 170)
                                    },
                                );
                                if close_resp.clicked() {
                                    self.should_close.store(true, Ordering::SeqCst);
                                    ctx.send_viewport_cmd(ViewportCommand::Close);
                                }

                                // Clear all button (when unpinned clips exist)
                                let has_unpinned = self.clips.iter().any(|c| !c.is_pinned);
                                if has_unpinned {
                                    ui.add_space(4.0);
                                    let btn = egui::Button::new(
                                        egui::RichText::new("Clear all")
                                            .size(11.0)
                                            .color(Color32::from_rgb(212, 212, 216)),
                                    )
                                    .fill(Color32::from_rgba_unmultiplied(255, 255, 255, 18))
                                    .stroke(Stroke::NONE)
                                    .corner_radius(CornerRadius::same(6));
                                    if ui.add(btn).clicked() {
                                        let _ = self.db.clear_unpinned();
                                        self.textures.clear();
                                        self.reload_clips();
                                    }
                                }
                            });
                        })
                        .response;

                    if header_resp.interact(Sense::drag()).dragged() {
                        ctx.send_viewport_cmd(ViewportCommand::StartDrag);
                    }

                    ui.add_space(6.0);

                    // --- Slim Search Input ---
                    Frame::NONE
                        .fill(Color32::from_rgba_unmultiplied(255, 255, 255, 12))
                        .stroke(Stroke::new(
                            1.0_f32,
                            if ctx.memory(|m| m.has_focus(search_id)) {
                                Color32::from_rgba_unmultiplied(129, 140, 248, 130)
                            } else {
                                Color32::from_rgba_unmultiplied(255, 255, 255, 20)
                            },
                        ))
                        .corner_radius(CornerRadius::same(8))
                        .inner_margin(Margin::symmetric(8, 5))
                        .show(ui, |ui| {
                            ui.horizontal(|ui| {
                                let (srect, _) =
                                    ui.allocate_exact_size(Vec2::splat(13.0), Sense::hover());
                                draw_search_icon(
                                    ui.painter(),
                                    srect,
                                    Color32::from_rgb(130, 134, 148),
                                );
                                ui.add_space(2.0);
                                let resp = ui.add_sized(
                                    Vec2::new(ui.available_width() - 18.0, 18.0),
                                    TextEdit::singleline(&mut self.search)
                                        .id(search_id)
                                        .frame(false)
                                        .font(egui::TextStyle::Body)
                                        .hint_text(
                                            egui::RichText::new("Search...")
                                                .size(12.0)
                                                .color(Color32::from_rgb(113, 113, 122)),
                                        ),
                                );
                                if self.first_frame {
                                    resp.request_focus();
                                    self.first_frame = false;
                                }
                                if !self.search.is_empty() {
                                    let (xrect, xresp) =
                                        ui.allocate_exact_size(Vec2::splat(14.0), Sense::click());
                                    draw_close_icon(
                                        ui.painter(),
                                        xrect,
                                        Color32::from_rgb(161, 161, 170),
                                    );
                                    if xresp.clicked() {
                                        self.search.clear();
                                        resp.request_focus();
                                    }
                                }
                            });
                        });

                    if self.search != self.last_search {
                        self.last_search = self.search.clone();
                        self.active_index = 0;
                        self.reload_clips();
                    }

                    ui.add_space(8.0);

                    // --- Scrollable Clip Card List ---
                    let mut action_copy: Option<Clip> = None;
                    let mut action_pin: Option<i64> = None;
                    let mut action_delete: Option<i64> = None;

                    ScrollArea::vertical()
                        .auto_shrink([false, false])
                        .show(ui, |ui| {
                            if self.clips.is_empty() {
                                ui.add_space(70.0);
                                ui.vertical_centered(|ui| {
                                    let (erect, _) =
                                        ui.allocate_exact_size(Vec2::splat(30.0), Sense::hover());
                                    draw_clipboard_icon(
                                        ui.painter(),
                                        erect,
                                        Color32::from_rgb(82, 82, 91),
                                    );
                                    ui.add_space(8.0);
                                    ui.label(
                                        egui::RichText::new(if self.search.trim().is_empty() {
                                            "Nothing here yet"
                                        } else {
                                            "No matches"
                                        })
                                        .size(13.0)
                                        .strong()
                                        .color(Color32::from_rgb(212, 212, 216)),
                                    );
                                    ui.add_space(3.0);
                                    ui.label(
                                        egui::RichText::new(if self.search.trim().is_empty() {
                                            "Copy any text or screenshot and it will appear here."
                                        } else {
                                            "Try another search term."
                                        })
                                        .size(11.0)
                                        .color(Color32::from_rgb(113, 113, 122)),
                                    );
                                });
                                return;
                            }

                            let clips_snapshot = self.clips.clone();
                            let card_width = ui.available_width();

                            for (idx, clip) in clips_snapshot.iter().enumerate() {
                                let is_active = idx == self.active_index;
                                let card_id = Id::new(("clip_card", clip.id));
                                let prev_hovered =
                                    ctx.data(|d| d.get_temp::<bool>(card_id).unwrap_or(false));

                                let fill = if is_active {
                                    Color32::from_rgba_unmultiplied(255, 255, 255, 27)
                                } else if prev_hovered {
                                    Color32::from_rgba_unmultiplied(255, 255, 255, 21)
                                } else {
                                    Color32::from_rgba_unmultiplied(255, 255, 255, 11)
                                };
                                let stroke = if is_active {
                                    Stroke::new(
                                        1.0_f32,
                                        Color32::from_rgba_unmultiplied(129, 140, 248, 125),
                                    )
                                } else {
                                    Stroke::new(
                                        1.0_f32,
                                        Color32::from_rgba_unmultiplied(255, 255, 255, 16),
                                    )
                                };

                                let thumb_tex = if clip.clip_type == "image" {
                                    self.get_or_load_thumb(ctx, clip)
                                } else {
                                    None
                                };

                                let frame_resp = Frame::NONE
                                    .fill(fill)
                                    .stroke(stroke)
                                    .corner_radius(CornerRadius::same(10))
                                    .inner_margin(Margin::symmetric(10, 8))
                                    .show(ui, |ui| {
                                        ui.set_width((card_width - 20.0).max(80.0));

                                        ui.horizontal_top(|ui| {
                                            let content_width = (ui.available_width() - 46.0).max(60.0);
                                            ui.allocate_ui_with_layout(
                                                Vec2::new(content_width, 0.0),
                                                Layout::top_down(Align::LEFT),
                                                |ui| {
                                                    if clip.clip_type == "image" {
                                                        if let Some(tex) = thumb_tex {
                                                            let orig = tex.size_vec2();
                                                            let max_w = content_width;
                                                            let max_h = 104.0;
                                                            let scale = (max_w / orig.x.max(1.0))
                                                                .min(max_h / orig.y.max(1.0))
                                                                .min(1.0);
                                                            let sz = orig * scale;
                                                            let (img_rect, _) = ui.allocate_exact_size(
                                                                sz,
                                                                Sense::hover(),
                                                            );
                                                            ui.painter().rect_filled(
                                                                img_rect,
                                                                CornerRadius::same(6),
                                                                Color32::from_rgb(18, 19, 25),
                                                            );
                                                            ui.painter().image(
                                                                tex.id(),
                                                                img_rect,
                                                                Rect::from_min_max(
                                                                    Pos2::ZERO,
                                                                    Pos2::new(1.0, 1.0),
                                                                ),
                                                                Color32::WHITE,
                                                            );
                                                            ui.painter().rect_stroke(
                                                                img_rect,
                                                                CornerRadius::same(6),
                                                                Stroke::new(
                                                                    1.0_f32,
                                                                    Color32::from_rgba_unmultiplied(
                                                                        255, 255, 255, 24,
                                                                    ),
                                                                ),
                                                                StrokeKind::Inside,
                                                            );
                                                        } else {
                                                            ui.label(
                                                                egui::RichText::new(&clip.preview)
                                                                    .size(12.0)
                                                                    .color(Color32::from_rgb(
                                                                        161, 161, 170,
                                                                    )),
                                                            );
                                                        }
                                                    } else if clip.clip_type == "color" {
                                                        ui.horizontal(|ui| {
                                                            if let Some(col) = &clip.metadata.color {
                                                                let (srect, _) = ui.allocate_exact_size(
                                                                    Vec2::splat(18.0),
                                                                    Sense::hover(),
                                                                );
                                                                ui.painter().rect_filled(
                                                                    srect,
                                                                    CornerRadius::same(5),
                                                                    Color32::from_rgba_unmultiplied(
                                                                        col.r,
                                                                        col.g,
                                                                        col.b,
                                                                        (col.a * 255.0) as u8,
                                                                    ),
                                                                );
                                                                ui.painter().rect_stroke(
                                                                    srect,
                                                                    CornerRadius::same(5),
                                                                    Stroke::new(
                                                                        1.0_f32,
                                                                        Color32::from_rgba_unmultiplied(
                                                                            255, 255, 255, 55,
                                                                        ),
                                                                    ),
                                                                    StrokeKind::Inside,
                                                                );
                                                            }
                                                            ui.label(
                                                                egui::RichText::new(clip.content.trim())
                                                                    .monospace()
                                                                    .size(12.5)
                                                                    .color(Color32::from_rgb(
                                                                        244, 244, 245,
                                                                    )),
                                                            );
                                                        });
                                                    } else {
                                                        let display =
                                                            truncate_lines(&clip.content, 3, 180);
                                                        let mut rt = egui::RichText::new(display)
                                                            .size(if clip.clip_type == "code" {
                                                                11.5
                                                            } else {
                                                                12.5
                                                            })
                                                            .color(Color32::from_rgb(240, 241, 245));
                                                        if clip.clip_type == "code" {
                                                            rt = rt.monospace();
                                                        }
                                                        ui.add(egui::Label::new(rt).wrap());
                                                    }
                                                },
                                            );

                                            // Right-aligned Pin + Delete buttons
                                            ui.with_layout(
                                                Layout::right_to_left(Align::Min),
                                                |ui| {
                                                    let show_actions = prev_hovered || is_active;

                                                    // Delete button (shown on hover/active)
                                                    let (del_rect, del_resp) =
                                                        ui.allocate_exact_size(
                                                            Vec2::splat(20.0),
                                                            Sense::click(),
                                                        );
                                                    if show_actions {
                                                        if del_resp.hovered() {
                                                            ui.painter().rect_filled(
                                                                del_rect,
                                                                CornerRadius::same(5),
                                                                Color32::from_rgba_unmultiplied(
                                                                    244, 63, 94, 42,
                                                                ),
                                                            );
                                                        }
                                                        draw_trash_icon(
                                                            ui.painter(),
                                                            del_rect,
                                                            if del_resp.hovered() {
                                                                Color32::from_rgb(251, 113, 133)
                                                            } else {
                                                                Color32::from_rgb(148, 152, 165)
                                                            },
                                                        );
                                                        if del_resp.clicked() {
                                                            action_delete = Some(clip.id);
                                                        }
                                                    }

                                                    // Pin button (always visible if pinned, else on hover)
                                                    let (pin_rect, pin_resp) =
                                                        ui.allocate_exact_size(
                                                            Vec2::splat(20.0),
                                                            Sense::click(),
                                                        );
                                                    if clip.is_pinned || show_actions {
                                                        if pin_resp.hovered() {
                                                            ui.painter().rect_filled(
                                                                pin_rect,
                                                                CornerRadius::same(5),
                                                                Color32::from_rgba_unmultiplied(
                                                                    255, 255, 255, 26,
                                                                ),
                                                            );
                                                        }
                                                        let pin_col = if clip.is_pinned {
                                                            Color32::from_rgb(251, 191, 36)
                                                        } else if pin_resp.hovered() {
                                                            Color32::WHITE
                                                        } else {
                                                            Color32::from_rgb(148, 152, 165)
                                                        };
                                                        draw_pin_icon(
                                                            ui.painter(),
                                                            pin_rect,
                                                            pin_col,
                                                            clip.is_pinned,
                                                        );
                                                        if pin_resp.clicked() {
                                                            action_pin = Some(clip.id);
                                                        }
                                                    }
                                                },
                                            );
                                        });
                                    });

                                let card_rect = frame_resp.response.rect;
                                let pointer_in_card = ctx
                                    .input(|i| i.pointer.hover_pos())
                                    .map(|p| card_rect.contains(p))
                                    .unwrap_or(false);
                                ctx.data_mut(|d| d.insert_temp(card_id, pointer_in_card));

                                // Click card body (leaving top-right 48x28 corner unobstructed for Pin & Delete)
                                let left_rect = Rect::from_min_max(
                                    card_rect.min,
                                    Pos2::new((card_rect.max.x - 48.0).max(card_rect.min.x), card_rect.max.y),
                                );
                                let bottom_right_rect = Rect::from_min_max(
                                    Pos2::new((card_rect.max.x - 48.0).max(card_rect.min.x), (card_rect.min.y + 28.0).min(card_rect.max.y)),
                                    card_rect.max,
                                );
                                let click_left = ui.interact(
                                    left_rect,
                                    card_id.with("click_l"),
                                    Sense::click(),
                                );
                                let click_br = ui.interact(
                                    bottom_right_rect,
                                    card_id.with("click_br"),
                                    Sense::click(),
                                );
                                if pointer_in_card {
                                    ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
                                    if ctx.input(|i| i.pointer.delta().length_sq() > 0.1) {
                                        self.active_index = idx;
                                    }
                                }
                                if (click_left.clicked() || click_br.clicked())
                                    && action_pin.is_none()
                                    && action_delete.is_none()
                                {
                                    action_copy = Some(clip.clone());
                                }

                                if is_active && self.scroll_to_active {
                                    frame_resp.response.scroll_to_me(Some(Align::Center));
                                    self.scroll_to_active = false;
                                }

                                ui.add_space(5.0);
                            }
                        });

                    if let Some(id) = action_pin {
                        let _ = self.db.toggle_pin(id);
                        self.reload_clips();
                    } else if let Some(id) = action_delete {
                        let _ = self.db.delete_clip(id);
                        self.textures.remove(&id);
                        self.reload_clips();
                    } else if let Some(clip) = action_copy {
                        self.copy_and_exit(ctx, &clip);
                    }
                });
            });
    }
}

pub fn run_popup() {
    let sock_path = ui_sock();
    let _ = fs::remove_file(&sock_path);

    let should_close = Arc::new(AtomicBool::new(false));
    let listener_flag = Arc::clone(&should_close);
    let sock_for_thread = sock_path.clone();

    let ctx_holder: Arc<std::sync::Mutex<Option<egui::Context>>> =
        Arc::new(std::sync::Mutex::new(None));
    let ctx_for_thread = Arc::clone(&ctx_holder);

    // Listen on saveboard-ui.sock so pressing Super+V again toggles the open popup closed
    if let Ok(listener) = UnixListener::bind(&sock_for_thread) {
        let _ = listener.set_nonblocking(true);
        thread::spawn(move || {
            while !listener_flag.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let mut buf = [0u8; 32];
                        if let Ok(n) = stream.read(&mut buf) {
                            let cmd = String::from_utf8_lossy(&buf[..n]).trim().to_ascii_lowercase();
                            if cmd == "close" || cmd == "toggle" || cmd == "quit" {
                                let _ = stream.write_all(b"ok\n");
                                listener_flag.store(true, Ordering::SeqCst);
                                if let Ok(guard) = ctx_for_thread.lock() {
                                    if let Some(ctx) = guard.as_ref() {
                                        ctx.send_viewport_cmd(ViewportCommand::Close);
                                        ctx.request_repaint();
                                    }
                                }
                                break;
                            }
                        }
                    }
                    Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(25));
                    }
                    Err(_) => break,
                }
            }
        });
    }

    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_title("SaveBoard")
            .with_app_id("saveboard")
            .with_inner_size([WIN_WIDTH, WIN_HEIGHT])
            .with_decorations(false)
            .with_transparent(true)
            .with_resizable(false)
            .with_always_on_top()
            .with_taskbar(false),
        ..Default::default()
    };

    let close_for_app = Arc::clone(&should_close);
    let _ = eframe::run_native(
        "SaveBoard",
        options,
        Box::new(move |cc| {
            if let Ok(mut guard) = ctx_holder.lock() {
                *guard = Some(cc.egui_ctx.clone());
            }
            Ok(Box::new(SaveBoardApp::new(cc, close_for_app)))
        }),
    );

    should_close.store(true, Ordering::SeqCst);
    let _ = fs::remove_file(&sock_path);
}
