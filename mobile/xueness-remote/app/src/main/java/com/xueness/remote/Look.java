package com.xueness.remote;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** How the native screens look: the phone page's own colours, its dark instrument plate and its round buttons. */
final class Look {
    private Look() { }

    static int dp(Context context, float value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }

    private static GradientDrawable shape(Context context, int fill, int stroke, float radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(fill);
        shape.setCornerRadius(dp(context, radius));
        if (stroke != 0) shape.setStroke(Math.max(1, dp(context, 1)), stroke);
        return shape;
    }

    /** The dark plate every Xueness instrument is drawn on, in light and dark alike. */
    static LinearLayout plate(Context context) {
        LinearLayout plate = new LinearLayout(context);
        plate.setOrientation(LinearLayout.VERTICAL);
        plate.setGravity(Gravity.CENTER_HORIZONTAL);
        plate.setBackground(shape(context, 0xFF0B0D12, 0, 20));
        plate.setPadding(dp(context, 22), dp(context, 26), dp(context, 22), dp(context, 24));
        return plate;
    }

    /** `primary` is the one thing to do next; the others stay outlines. */
    static void style(Button button, boolean primary) {
        Context context = button.getContext();
        int ink = context.getColor(R.color.text_primary), surface = context.getColor(R.color.surface_bg), edge = context.getColor(R.color.bar_divider);
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(primary ? 0x33FFFFFF : 0x22888888),
            shape(context, primary ? ink : surface, primary ? 0 : edge, 26), shape(context, 0xFFFFFFFF, 0, 26)));
        button.setTextColor(primary ? surface : ink);
        button.setTextSize(15.5f);
        button.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        button.setStateListAnimator(null);
        button.setMinHeight(dp(context, 52));
        button.setMinimumHeight(dp(context, 52));
    }

    /** One numbered step of the first set-up: the number as in a formula, the words beside it. */
    static View step(Context context, int number, String words) {
        LinearLayout row = new LinearLayout(context);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setPadding(0, dp(context, 9), 0, dp(context, 9));
        TextView mark = new TextView(context);
        mark.setText(String.valueOf(number));
        mark.setTypeface(Typeface.create(Typeface.SERIF, Typeface.ITALIC));
        mark.setTextSize(22);
        mark.setTextColor(context.getColor(R.color.text_primary));
        row.addView(mark, new LinearLayout.LayoutParams(dp(context, 34), ViewGroup.LayoutParams.WRAP_CONTENT));
        TextView text = new TextView(context);
        text.setText(words);
        text.setTextSize(15);
        text.setLineSpacing(0, 1.35f);
        text.setTextColor(context.getColor(R.color.text_secondary));
        row.addView(text, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        return row;
    }
}
