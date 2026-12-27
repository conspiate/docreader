package com.docreader.app;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.annotation.ActivityCallback;
import java.io.IOException;
import java.io.OutputStream;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.VelocityTracker;
import android.view.ViewConfiguration;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

public class MainActivity extends BridgeActivity {
    private volatile boolean reading;
    private int captured;
    private volatile boolean touchActive;
    private volatile int toolbarHeight, stripWidth;

    // 仅写入用户在系统文件选择器中指定的目标，不申请存储权限。
    @CapacitorPlugin(name = "LibraryExport")
    public static class LibraryExport extends Plugin {
        private OutputStream stream;
        private boolean choosing;

        @PluginMethod
        public synchronized void begin(PluginCall call) {
            if (stream != null || choosing) { call.reject("已有导出任务"); return; }
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            boolean notes = call.getBoolean("notes", false);
            intent.setType(notes ? "text/markdown" : "application/octet-stream");
            intent.putExtra(Intent.EXTRA_TITLE, "DocReader-" + System.currentTimeMillis() + (notes ? ".md" : ".drbackup"));
            choosing = true;
            getActivity().runOnUiThread(() -> {
                try { startActivityForResult(call, intent, "selected"); }
                catch (RuntimeException ex) {
                    synchronized (this) { choosing = false; }
                    call.reject("无法打开文件选择器");
                }
            });
        }

        @ActivityCallback
        private synchronized void selected(PluginCall call, ActivityResult result) {
            choosing = false;
            if (call == null) return;
            Intent data = result.getData();
            if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
                call.reject("已取消导出"); return;
            }
            try {
                stream = getContext().getContentResolver().openOutputStream(data.getData(), "wt");
                if (stream == null) throw new IOException();
                call.resolve();
            } catch (Exception ex) { call.reject("无法写入，请更换保存位置"); }
        }

        @PluginMethod
        public synchronized void append(PluginCall call) {
            if (stream == null) { call.reject("请重新选择保存位置"); return; }
            try {
                stream.write(Base64.decode(call.getString("chunk", ""), Base64.NO_WRAP));
                call.resolve();
            } catch (Exception ex) { call.reject("写入失败，请检查剩余空间"); }
        }

        @PluginMethod
        public synchronized void finish(PluginCall call) {
            try {
                if (stream == null) { call.reject("文件未打开"); return; }
                stream.close();
                call.resolve();
            } catch (IOException ex) { call.reject("保存失败，请重新备份"); }
            finally { stream = null; }
        }

        @Override
        protected synchronized void handleOnDestroy() {
            try { if (stream != null) stream.close(); } catch (IOException ignored) {}
            stream = null;
        }
    }

    @CapacitorPlugin(name = "ReadingKeys")
    public static class ReadingKeys extends Plugin {
        @PluginMethod
        public void setEnabled(PluginCall call) {
            MainActivity host = (MainActivity) getActivity();
            host.reading = call.getBoolean("enabled", false);
            host.toolbarHeight = call.getInt("top", 0);
            host.stripWidth = call.getInt("right", 0);
            host.touchActive = call.getBoolean("active", false);
            call.resolve();
        }
    }

    @Override
    protected void onCreate(Bundle state) {
        registerPlugin(ReadingKeys.class);
        registerPlugin(LibraryExport.class);
        super.onCreate(state);
        if (bridge != null) {
            WebView web = bridge.getWebView();
            ScrollGuard guard = new ScrollGuard(web);
            web.setOnTouchListener((view, event) -> guard.handle(event));
        }
    }

    // 正常手势交给 WebView。仅在单指纵滑已超过阈值、正文仍停在原位时接手。
    private final class ScrollGuard {
        private final WebView web;
        private final int slop, minSpeed, maxSpeed;
        private float x0, y0, lastY;
        private int startScroll;
        private boolean owned;
        private VelocityTracker velocity;

        ScrollGuard(WebView web) {
            this.web = web;
            ViewConfiguration config = ViewConfiguration.get(web.getContext());
            slop = config.getScaledTouchSlop();
            minSpeed = config.getScaledMinimumFlingVelocity();
            maxSpeed = config.getScaledMaximumFlingVelocity();
        }

        private void reset() {
            if (velocity != null) velocity.recycle();
            velocity = null;
            owned = false;
        }

        boolean handle(MotionEvent e) {
            int action = e.getActionMasked();
            if (action == MotionEvent.ACTION_DOWN) {
                reset();
                if (!touchActive || e.getY() < toolbarHeight ||
                        e.getX() >= web.getWidth() - stripWidth ||
                        e.getToolType(0) != MotionEvent.TOOL_TYPE_FINGER) return false;
                x0 = e.getX();
                y0 = lastY = e.getY();
                startScroll = web.getScrollY();
                velocity = VelocityTracker.obtain();
            }
            if (velocity == null) return false;
            if (!touchActive || action == MotionEvent.ACTION_CANCEL) {
                boolean handled = owned;
                reset();
                return handled;
            }
            if (e.getPointerCount() > 1) {
                // 尚未接手时整个多指序列保持原生。已接手时在抬指后重新定位。
                if (!owned) { reset(); return false; }
                if (action == MotionEvent.ACTION_POINTER_UP && e.getPointerCount() == 2) {
                    lastY = e.getY(1 - e.getActionIndex());
                    velocity.clear();
                }
                return true;
            }
            velocity.addMovement(e);
            if (action == MotionEvent.ACTION_UP) {
                boolean handled = owned;
                if (owned) {
                    velocity.computeCurrentVelocity(1000, maxSpeed);
                    int speed = Math.round(-velocity.getYVelocity());
                    if (Math.abs(speed) >= minSpeed) web.flingScroll(0, speed);
                }
                reset();
                return handled;
            }
            if (action != MotionEvent.ACTION_MOVE) return owned;
            if (!owned) {
                float dx = Math.abs(e.getX() - x0), dy = Math.abs(e.getY() - y0);
                long elapsed = e.getEventTime() - e.getDownTime();
                if (web.getScrollY() != startScroll || (dx > slop && dx >= dy) ||
                        elapsed >= ViewConfiguration.getLongPressTimeout()) {
                    reset();
                    return false;
                }
                if (dy < 2 * slop || dy < 1.4f * dx || elapsed < 65) return false;
                if (!web.canScrollVertically(e.getY() < y0 ? 1 : -1)) return false;
                MotionEvent cancel = MotionEvent.obtain(e);
                cancel.setAction(MotionEvent.ACTION_CANCEL);
                web.onTouchEvent(cancel);
                cancel.recycle();
                owned = true;
            }
            int delta = Math.round(lastY - e.getY());
            if (delta != 0) {
                web.scrollBy(0, delta);
                lastY -= delta;
            }
            return true;
        }
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        int bit = code == KeyEvent.KEYCODE_VOLUME_UP ? 1 :
                  code == KeyEvent.KEYCODE_VOLUME_DOWN ? 2 : 0;
        if (bit != 0) {
            // 一次按下只翻一次，抬起事件与按下事件交给同一方处理。
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                captured &= ~bit;
                if (reading && bridge != null && hasWindowFocus()) {
                    captured |= bit;
                    bridge.triggerWindowJSEvent(bit == 1 ? "readerPrevious" : "readerNext");
                }
            }
            if ((captured & bit) != 0) {
                if (event.getAction() == KeyEvent.ACTION_UP) captured &= ~bit;
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }
}
