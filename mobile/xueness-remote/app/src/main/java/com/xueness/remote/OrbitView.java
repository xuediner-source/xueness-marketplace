package com.xueness.remote;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.os.SystemClock;
import android.view.View;

/**
 * The computer as an atom, the same figure the phone page opens with: the electrons run while the app is connecting,
 * rest while it waits, and the outer one turns amber when the connection failed.
 */
final class OrbitView extends View {
    enum Mode { REST, BUSY, TROUBLE }

    private static final float[][] ORBITS = {{34, 15, -18}, {54, 24, 24}, {74, 33, -8}};
    private static final float[] PHASE = {0.2f, 0.62f, 0.07f};
    private static final float[] SECONDS = {2.4f, 3.6f, 5.2f};
    private static final int LIGHT = 0xFFEEF1F7, BLUE = 0xFF41C8FF, AMBER = 0xFFFFC043, PATH = 0x33FFFFFF;

    private final Paint line = new Paint(Paint.ANTI_ALIAS_FLAG), dot = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF box = new RectF();
    private Mode mode = Mode.REST;
    private long since = SystemClock.uptimeMillis();

    OrbitView(Context context) {
        super(context);
        line.setStyle(Paint.Style.STROKE);
        line.setColor(PATH);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    void show(Mode next) {
        if (mode == next) return;
        mode = next;
        since = SystemClock.uptimeMillis();
        invalidate();
    }

    @Override protected void onMeasure(int widthSpec, int heightSpec) {
        int width = MeasureSpec.getSize(widthSpec);
        setMeasuredDimension(width, resolveSize(Math.round(width * 116f / 164f), heightSpec));
    }

    @Override protected void onDraw(Canvas canvas) {
        float unit = Math.min(getWidth() / 164f, getHeight() / 116f);
        boolean moves = mode == Mode.BUSY && ValueAnimator.areAnimatorsEnabled();
        float seconds = (SystemClock.uptimeMillis() - since) / 1000f;
        line.setStrokeWidth(Math.max(1f, 0.8f * unit));
        canvas.save();
        canvas.translate(getWidth() / 2f, getHeight() / 2f);
        for (int i = 0; i < ORBITS.length; i++) {
            float rx = ORBITS[i][0] * unit, ry = ORBITS[i][1] * unit;
            canvas.save();
            canvas.rotate(ORBITS[i][2]);
            box.set(-rx, -ry, rx, ry);
            canvas.drawOval(box, line);
            double angle = 2 * Math.PI * (PHASE[i] + (moves ? seconds / SECONDS[i] : 0));
            dot.setColor(mode == Mode.TROUBLE && i == 2 ? AMBER : i == 0 || mode == Mode.BUSY ? BLUE : LIGHT);
            dot.setAlpha(mode == Mode.REST && i > 0 ? 130 : 255);
            canvas.drawCircle((float) (rx * Math.cos(angle)), (float) (ry * Math.sin(angle)), 4f * unit, dot);
            canvas.restore();
        }
        dot.setColor(LIGHT);
        canvas.drawCircle(0, 0, 7f * unit, dot);
        canvas.restore();
        if (moves && isShown()) postInvalidateOnAnimation();
    }
}
