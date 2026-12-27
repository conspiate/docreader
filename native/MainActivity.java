package com.docreader.app;

import android.os.Bundle;
import android.view.KeyEvent;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

public class MainActivity extends BridgeActivity {
    private volatile boolean reading;
    private int captured;

    @CapacitorPlugin(name = "ReadingKeys")
    public static class ReadingKeys extends Plugin {
        @PluginMethod
        public void setEnabled(PluginCall call) {
            ((MainActivity) getActivity()).reading = call.getBoolean("enabled", false);
            call.resolve();
        }
    }

    @Override
    protected void onCreate(Bundle state) {
        registerPlugin(ReadingKeys.class);
        super.onCreate(state);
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
