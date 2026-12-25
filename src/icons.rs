use eframe::egui::{Color32, CornerRadius, Painter, Pos2, Rect, Stroke, Vec2};

pub fn draw_clipboard_icon(painter: &Painter, rect: Rect, color: Color32) {
    let s = rect.width().min(rect.height());
    let c = rect.center();
    let stroke = Stroke::new(1.5_f32, color);

    let board = Rect::from_center_size(
        Pos2::new(c.x, c.y + s * 0.06),
        Vec2::new(s * 0.68, s * 0.76),
    );
    painter.rect_stroke(board, CornerRadius::same(2), stroke, eframe::egui::StrokeKind::Middle);

    let clip = Rect::from_center_size(
        Pos2::new(c.x, board.top()),
        Vec2::new(s * 0.34, s * 0.2),
    );
    painter.rect_filled(clip, CornerRadius::same(2), color);

    let l1_y = c.y + s * 0.02;
    let l2_y = c.y + s * 0.22;
    painter.line_segment(
        [Pos2::new(c.x - s * 0.18, l1_y), Pos2::new(c.x + s * 0.18, l1_y)],
        Stroke::new(1.3_f32, color),
    );
    painter.line_segment(
        [Pos2::new(c.x - s * 0.18, l2_y), Pos2::new(c.x + s * 0.08, l2_y)],
        Stroke::new(1.3_f32, color),
    );
}

pub fn draw_search_icon(painter: &Painter, rect: Rect, color: Color32) {
    let s = rect.width().min(rect.height());
    let c = Pos2::new(rect.center().x - s * 0.08, rect.center().y - s * 0.08);
    let r = s * 0.28;
    let stroke = Stroke::new(1.5_f32, color);
    painter.circle_stroke(c, r, stroke);
    let d = r * 0.72;
    painter.line_segment(
        [
            Pos2::new(c.x + d, c.y + d),
            Pos2::new(rect.right() - s * 0.14, rect.bottom() - s * 0.14),
        ],
        stroke,
    );
}

pub fn draw_close_icon(painter: &Painter, rect: Rect, color: Color32) {
    let r = rect.shrink(rect.width() * 0.26);
    let stroke = Stroke::new(1.6_f32, color);
    painter.line_segment([r.left_top(), r.right_bottom()], stroke);
    painter.line_segment([r.right_top(), r.left_bottom()], stroke);
}

pub fn draw_pin_icon(painter: &Painter, rect: Rect, color: Color32, filled: bool) {
    let s = rect.width().min(rect.height());
    let c = rect.center();
    let stroke = Stroke::new(1.4_f32, color);

    // Pin head tilted 45 deg (clean minimal pushpin)
    let head_center = Pos2::new(c.x + s * 0.12, c.y - s * 0.14);
    let head_r = s * 0.2;
    if filled {
        painter.circle_filled(head_center, head_r, color);
    } else {
        painter.circle_stroke(head_center, head_r, stroke);
    }

    // Collar crossbar
    painter.line_segment(
        [
            Pos2::new(c.x - s * 0.14, c.y - s * 0.1),
            Pos2::new(c.x + s * 0.1, c.y + s * 0.14),
        ],
        Stroke::new(1.6_f32, color),
    );

    // Pin needle down-left
    painter.line_segment(
        [
            Pos2::new(c.x - s * 0.02, c.y + s * 0.02),
            Pos2::new(c.x - s * 0.28, c.y + s * 0.28),
        ],
        Stroke::new(1.5_f32, color),
    );
}

pub fn draw_trash_icon(painter: &Painter, rect: Rect, color: Color32) {
    let s = rect.width().min(rect.height());
    let c = rect.center();
    let stroke = Stroke::new(1.4_f32, color);

    // Top lid
    let lid_y = c.y - s * 0.24;
    painter.line_segment(
        [Pos2::new(c.x - s * 0.28, lid_y), Pos2::new(c.x + s * 0.28, lid_y)],
        stroke,
    );
    // Lid handle
    painter.line_segment(
        [
            Pos2::new(c.x - s * 0.1, lid_y - s * 0.09),
            Pos2::new(c.x + s * 0.1, lid_y - s * 0.09),
        ],
        stroke,
    );

    // Can body
    let body = Rect::from_min_max(
        Pos2::new(c.x - s * 0.22, lid_y + s * 0.05),
        Pos2::new(c.x + s * 0.22, c.y + s * 0.3),
    );
    painter.rect_stroke(body, CornerRadius::same(1), stroke, eframe::egui::StrokeKind::Middle);

    // Inner vertical ribs
    let x1 = c.x - s * 0.07;
    let x2 = c.x + s * 0.07;
    painter.line_segment(
        [Pos2::new(x1, body.top() + s * 0.07), Pos2::new(x1, body.bottom() - s * 0.07)],
        Stroke::new(1.1_f32, color),
    );
    painter.line_segment(
        [Pos2::new(x2, body.top() + s * 0.07), Pos2::new(x2, body.bottom() - s * 0.07)],
        Stroke::new(1.1_f32, color),
    );
}
