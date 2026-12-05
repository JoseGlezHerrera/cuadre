package com.joseglezherrera.cuadre;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Plugins propios (app/native/android): se registran antes de crear el puente
        registerPlugin(ShareIntentPlugin.class);
        registerPlugin(MarketDataPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
