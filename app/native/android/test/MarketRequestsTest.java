package com.joseglezherrera.cuadre;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.Test;

/**
 * Lista cerrada de peticiones de cotizaciones: solo hosts conocidos, por HTTPS, con argumentos validados.
 * Se ejecuta en CI con ./gradlew testDebugUnitTest.
 */
public class MarketRequestsTest {

    private static MarketRequests.Args args(Object... kv) {
        final Map<String, Object> m = new HashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put((String) kv[i], kv[i + 1]);
        return new MarketRequests.Args() {
            @Override
            public String string(String key) {
                Object v = m.get(key);
                return v instanceof String ? (String) v : null;
            }

            @Override
            @SuppressWarnings("unchecked")
            public List<String> strings(String key) {
                Object v = m.get(key);
                return v instanceof List ? (List<String>) v : null;
            }

            @Override
            public Integer integer(String key) {
                Object v = m.get(key);
                return v instanceof Integer ? (Integer) v : null;
            }
        };
    }

    private static void rejected(String endpoint, MarketRequests.Args a) {
        try {
            MarketRequests.build(endpoint, a);
            fail("debería rechazar " + endpoint);
        } catch (IllegalArgumentException expected) {
            // bien
        }
    }

    @Test
    public void preciosEnLote() {
        MarketRequests.Built b = MarketRequests.build("eodhd.realtime", args("codes", Arrays.asList("NVD.F", "NVDA.US", "IE00BYX5MX67.EUFUND")));
        assertEquals("https://eodhd.com/api/real-time/NVD.F?fmt=json&s=NVDA.US,IE00BYX5MX67.EUFUND", b.url);
        assertTrue(b.needsKey);
        // La descripción de la petición no lleva la clave: se añade solo al conectar
        assertFalse(b.url.contains("api_token"));
    }

    @Test
    public void laClaveSoloVaAEodhdYAlFinal() {
        MarketRequests.Built rt = MarketRequests.build("eodhd.realtime", args("codes", Collections.singletonList("NVD.F")));
        assertEquals("https://eodhd.com/api/real-time/NVD.F?fmt=json&api_token=abc123.XYZ_9-q", MarketRequests.urlWithKey(rt, "abc123.XYZ_9-q"));
        MarketRequests.Built user = MarketRequests.build("eodhd.user", args());
        assertEquals("https://eodhd.com/api/user?api_token=abc123.XYZ_9-q", MarketRequests.urlWithKey(user, "abc123.XYZ_9-q"));
        // Al BCE, nunca
        MarketRequests.Built fx = MarketRequests.build("ecb.fx", args("currencies", Collections.singletonList("USD")));
        assertEquals(fx.url, MarketRequests.urlWithKey(fx, "abc123.XYZ_9-q"));
        // Una clave rara no se mete en la URL
        for (String bad : new String[] { null, "corta", "con&parametro=1x", "abc12345#frag", "abc12345 espacio" }) {
            try {
                MarketRequests.urlWithKey(rt, bad);
                fail("debería rechazar la clave " + bad);
            } catch (IllegalArgumentException expected) {
                // bien
            }
        }
    }

    @Test
    public void historicoBusquedaCuentaYCambio() {
        assertEquals(
            "https://eodhd.com/api/eod/IE00BYX5MX67.EUFUND?fmt=json&period=d&from=2026-11-20&to=2026-12-04",
            MarketRequests.build("eodhd.eod", args("code", "IE00BYX5MX67.EUFUND", "from", "2026-11-20", "to", "2026-12-04")).url);
        assertEquals("https://eodhd.com/api/search/US67066G1040?fmt=json&limit=50", MarketRequests.build("eodhd.search", args("query", "US67066G1040", "limit", 50)).url);
        assertEquals("https://eodhd.com/api/search/Nestl%C3%A9%20SA?fmt=json&limit=20", MarketRequests.build("eodhd.search", args("query", "Nestlé SA", "limit", 20)).url);
        assertEquals("https://eodhd.com/api/user", MarketRequests.build("eodhd.user", args()).url);
        assertEquals(
            "https://eodhd.com/api/intraday/NVDA.US?fmt=json&interval=5m&from=1780200000&to=1780300000",
            MarketRequests.build("eodhd.intraday", args("code", "NVDA.US", "from", 1780200000, "to", 1780300000)).url);
        MarketRequests.Built fx = MarketRequests.build("ecb.fx", args("currencies", Arrays.asList("USD", "GBP")));
        assertEquals("https://data-api.ecb.europa.eu/service/data/EXR/D.GBP+USD.EUR.SP00.A?lastNObservations=1&detail=dataonly&format=csvdata", fx.url);
        assertFalse(fx.needsKey);
        // Serie que acaba hoy (cambio de un día pasado): solo un número de observaciones, nunca fechas
        assertEquals(
            "https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?lastNObservations=300&detail=dataonly&format=csvdata",
            MarketRequests.build("ecb.fx", args("currencies", Collections.singletonList("USD"), "last", 300)).url);
    }

    @Test
    public void soloHostsConocidosYSiempreHttps() {
        for (String e : new String[] { "eodhd.realtime", "eodhd.eod", "eodhd.search", "eodhd.user", "ecb.fx" }) {
            MarketRequests.Built b;
            switch (e) {
                case "eodhd.realtime":
                    b = MarketRequests.build(e, args("codes", Collections.singletonList("A.US")));
                    break;
                case "eodhd.eod":
                    b = MarketRequests.build(e, args("code", "A.US", "from", "2026-01-01", "to", "2026-01-02"));
                    break;
                case "eodhd.search":
                    b = MarketRequests.build(e, args("query", "Apple", "limit", 5));
                    break;
                case "ecb.fx":
                    b = MarketRequests.build(e, args("currencies", Collections.singletonList("USD")));
                    break;
                default:
                    b = MarketRequests.build(e, args());
            }
            assertTrue(b.url, b.url.startsWith("https://" + b.host + "/"));
            assertTrue(b.host, MarketRequests.HOSTS.contains(b.host));
        }
    }

    @Test
    public void rechazaLoQueNoEsUnSimbolo() {
        rejected("eodhd.realtime", args("codes", Collections.singletonList("150.00")));
        rejected("eodhd.realtime", args("codes", Collections.singletonList("A.US?api_token=x")));
        rejected("eodhd.realtime", args("codes", Collections.singletonList("../user")));
        rejected("eodhd.realtime", args("codes", Collections.singletonList("a.us")));
        rejected("eodhd.realtime", args("codes", Collections.<String>emptyList()));
        rejected("eodhd.realtime", args("codes", Arrays.asList("A.US", "A.US")));
        rejected("eodhd.realtime", args("codes", Collections.nCopies(16, "A.US")));
        rejected("eodhd.realtime", args());
        rejected("eodhd.eod", args("code", "A.US", "from", "2026-12-04", "to", "2026-01-01"));
        rejected("eodhd.eod", args("code", "A.US", "from", "ayer", "to", "2026-01-01"));
        rejected("eodhd.eod", args("code", "A.US", "from", "2026-13-01", "to", "2026-12-01"));
    }

    @Test
    public void rechazaBusquedasRarasYLimitesFueraDeRango() {
        rejected("eodhd.search", args("query", "a/../../user", "limit", 5));
        rejected("eodhd.search", args("query", "x?api_token=1", "limit", 5));
        rejected("eodhd.search", args("query", "<script>", "limit", 5));
        rejected("eodhd.search", args("query", "   ", "limit", 5));
        rejected("eodhd.search", args("query", "", "limit", 5));
        rejected("eodhd.search", args("query", "Apple", "limit", 0));
        rejected("eodhd.search", args("query", "Apple", "limit", 51));
        rejected("eodhd.search", args("query", "Apple"));
        StringBuilder longQuery = new StringBuilder();
        for (int i = 0; i < 41; i++) longQuery.append('a');
        rejected("eodhd.search", args("query", longQuery.toString(), "limit", 5));
    }

    @Test
    public void rechazaVentanasIntradiaRaras() {
        rejected("eodhd.intraday", args("code", "NVDA.US", "from", 1780300000, "to", 1780200000));
        rejected("eodhd.intraday", args("code", "NVDA.US", "from", 1780000000, "to", 1781000000)); // más de una semana
        rejected("eodhd.intraday", args("code", "NVDA.US", "from", 5, "to", 100));
        rejected("eodhd.intraday", args("code", "NVDA.US", "from", 1780200000));
        rejected("eodhd.intraday", args("code", "../user", "from", 1780200000, "to", 1780300000));
    }

    @Test
    public void rechazaMonedasQueNoPublicaElBce() {
        rejected("ecb.fx", args("currencies", Collections.singletonList("EUR")));
        rejected("ecb.fx", args("currencies", Collections.singletonList("XXX")));
        rejected("ecb.fx", args("currencies", Arrays.asList("USD", "USD")));
        rejected("ecb.fx", args("currencies", Collections.singletonList("usd")));
        rejected("ecb.fx", args("currencies", Collections.singletonList("USD"), "last", 0));
        rejected("ecb.fx", args("currencies", Collections.singletonList("USD"), "last", 301));
    }

    @Test
    public void rechazaEndpointsDesconocidos() {
        rejected("http.get", args("url", "https://example.com"));
        rejected("", args());
        rejected(null, args());
    }

    @Test
    public void formatoDeLaClave() {
        assertTrue(MarketRequests.validKey("6543210abcdef.12345678"));
        assertFalse(MarketRequests.validKey("corta"));
        assertFalse(MarketRequests.validKey("con espacio 12345"));
        assertFalse(MarketRequests.validKey("clave\nconsalto"));
        assertFalse(MarketRequests.validKey(null));
    }
}
