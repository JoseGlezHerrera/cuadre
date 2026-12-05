package com.joseglezherrera.cuadre;

import java.io.UnsupportedEncodingException;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Lista cerrada de peticiones de cotizaciones: la interfaz solo puede pedir una de estas, con sus argumentos
 * validados aquí (otra vez, aunque ya lo haga la parte web). No hay URL libre: el host, la ruta y los
 * parámetros los pone este código. Solo salen símbolos, ISIN, monedas, fechas de ventanas fijas y el texto del
 * buscador; nunca importes ni nada de tus cuentas.
 *
 * Java puro (sin Android) para probarlo con JUnit: android/app/src/test/.../MarketRequestsTest.java.
 * Fuente: app/native/android/ (scripts/harden_android.py la copia al proyecto Android).
 */
final class MarketRequests {

    static final String EODHD_HOST = "eodhd.com";
    static final String ECB_HOST = "data-api.ecb.europa.eu";
    static final Set<String> HOSTS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(EODHD_HOST, ECB_HOST)));

    static final Pattern CODE = Pattern.compile("^[A-Z0-9][A-Z0-9-]{0,14}\\.[A-Z]{1,10}$");
    static final Pattern ISIN = Pattern.compile("^[A-Z]{2}[A-Z0-9]{9}[0-9]$");
    static final Pattern DATE = Pattern.compile("^(19|20)\\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$");
    /** Lo que se escribe en el buscador: letras (también con acentos), números, espacios y . & ' - */
    static final Pattern QUERY = Pattern.compile("^[\\p{L}\\p{N} .&'-]{1,40}$");
    /** Claves de EODHD: letras, números, punto, guion y guion bajo. */
    static final Pattern KEY = Pattern.compile("^[A-Za-z0-9._-]{8,128}$");
    static final int MAX_CODES = 15;
    static final int MAX_LIMIT = 50;
    /** Observaciones del BCE: la última o una serie que acaba hoy (para el cambio de un día pasado). */
    static final int MAX_OBSERVATIONS = 300;
    /** Precios intradía: instantes (segundos) entre 2000 y 2100, y como mucho una semana. */
    static final long MIN_UNIX = 946_684_800L;
    static final long MAX_UNIX = 4_102_444_800L;
    static final long MAX_INTRADAY_SPAN = 7L * 24 * 3600;

    /** Las que publica el BCE frente al euro. */
    static final Set<String> ECB_CURRENCIES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
        "USD", "JPY", "CZK", "DKK", "GBP", "HUF", "PLN", "RON", "SEK", "CHF", "ISK", "NOK", "TRY", "AUD", "BRL",
        "CAD", "CNY", "HKD", "IDR", "ILS", "INR", "KRW", "MXN", "MYR", "NZD", "PHP", "SGD", "THB", "ZAR")));

    /** Argumentos que llegan de la interfaz (en el plugin, un JSObject; en las pruebas, un mapa). */
    interface Args {
        String string(String key);

        /** null si falta o si algún elemento no es texto. */
        List<String> strings(String key);

        /** null si falta o no es un número entero. */
        Integer integer(String key);
    }

    static final class Built {
        final String url;
        final String host;
        final boolean needsKey;
        final String accept;

        Built(String host, String pathAndQuery, boolean needsKey, String accept) {
            this.url = "https://" + host + pathAndQuery;
            this.host = host;
            this.needsKey = needsKey;
            this.accept = accept;
        }
    }

    private MarketRequests() {}

    static boolean validKey(String key) {
        return key != null && KEY.matcher(key).matches();
    }

    /**
     * URL final de la petición. EODHD solo acepta la clave como parámetro «api_token» de la URL (no admite
     * cabeceras), así que se añade aquí, al final y codificada. Esa URL solo vive dentro del plugin: nunca se
     * registra, no se devuelve a la interfaz y la conexión no sigue redirecciones (la clave no puede acabar
     * en otro sitio). Al BCE nunca se le manda.
     */
    static String urlWithKey(Built b, String key) {
        if (!b.needsKey) return b.url;
        if (!validKey(key)) throw new IllegalArgumentException("clave");
        return b.url + (b.url.indexOf('?') >= 0 ? "&" : "?") + "api_token=" + pathSegment(key);
    }

    static Built build(String endpoint, Args args) {
        if (endpoint == null) throw new IllegalArgumentException("sin endpoint");
        switch (endpoint) {
            case "eodhd.realtime": {
                List<String> codes = args.strings("codes");
                if (codes == null || codes.isEmpty() || codes.size() > MAX_CODES) throw new IllegalArgumentException("codes");
                for (String c : codes) requireMatch(CODE, c, "code");
                if (new HashSet<>(codes).size() != codes.size()) throw new IllegalArgumentException("codes repetidos");
                StringBuilder q = new StringBuilder("/api/real-time/").append(codes.get(0)).append("?fmt=json");
                if (codes.size() > 1) q.append("&s=").append(join(",", codes.subList(1, codes.size())));
                return new Built(EODHD_HOST, q.toString(), true, "application/json");
            }
            case "eodhd.eod": {
                String code = requireMatch(CODE, args.string("code"), "code");
                String from = requireMatch(DATE, args.string("from"), "from");
                String to = requireMatch(DATE, args.string("to"), "to");
                if (from.compareTo(to) > 0) throw new IllegalArgumentException("from > to");
                return new Built(EODHD_HOST, "/api/eod/" + code + "?fmt=json&period=d&from=" + from + "&to=" + to, true, "application/json");
            }
            case "eodhd.search": {
                String query = args.string("query");
                if (query == null || !(ISIN.matcher(query).matches() || QUERY.matcher(query).matches()) || query.trim().isEmpty()) {
                    throw new IllegalArgumentException("query");
                }
                Integer limit = args.integer("limit");
                if (limit == null || limit < 1 || limit > MAX_LIMIT) throw new IllegalArgumentException("limit");
                return new Built(EODHD_HOST, "/api/search/" + pathSegment(query.trim()) + "?fmt=json&limit=" + limit, true, "application/json");
            }
            case "eodhd.user":
                return new Built(EODHD_HOST, "/api/user", true, "application/json");
            case "eodhd.intraday": {
                String code = requireMatch(CODE, args.string("code"), "code");
                Integer from = args.integer("from");
                Integer to = args.integer("to");
                if (from == null || to == null) throw new IllegalArgumentException("from/to");
                long f = from.longValue();
                long t = to.longValue();
                if (f < MIN_UNIX || t > MAX_UNIX || f >= t || t - f > MAX_INTRADAY_SPAN) throw new IllegalArgumentException("ventana");
                return new Built(EODHD_HOST, "/api/intraday/" + code + "?fmt=json&interval=5m&from=" + f + "&to=" + t, true, "application/json");
            }
            case "ecb.fx": {
                List<String> cur = args.strings("currencies");
                if (cur == null || cur.isEmpty() || cur.size() > ECB_CURRENCIES.size()) throw new IllegalArgumentException("currencies");
                List<String> sorted = new ArrayList<>(new HashSet<>(cur));
                if (sorted.size() != cur.size()) throw new IllegalArgumentException("monedas repetidas");
                for (String c : sorted) {
                    if (c == null || !ECB_CURRENCIES.contains(c)) throw new IllegalArgumentException("moneda");
                }
                Collections.sort(sorted);
                Integer last = args.integer("last");
                if (last == null) last = 1;
                if (last < 1 || last > MAX_OBSERVATIONS) throw new IllegalArgumentException("last");
                return new Built(
                    ECB_HOST,
                    "/service/data/EXR/D." + join("+", sorted) + ".EUR.SP00.A?lastNObservations=" + last + "&detail=dataonly&format=csvdata",
                    false,
                    "text/csv");
            }
            default:
                throw new IllegalArgumentException("endpoint desconocido");
        }
    }

    /** String.join es de API 26 y la app admite desde la 24. */
    private static String join(String sep, List<String> parts) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < parts.size(); i++) {
            if (i > 0) sb.append(sep);
            sb.append(parts.get(i));
        }
        return sb.toString();
    }

    private static String requireMatch(Pattern p, String v, String what) {
        if (v == null || !p.matcher(v).matches()) throw new IllegalArgumentException(what);
        return v;
    }

    /** Texto del buscador como segmento de ruta (espacios como %20, nunca «+»). */
    static String pathSegment(String s) {
        try {
            return URLEncoder.encode(s, "UTF-8").replace("+", "%20");
        } catch (UnsupportedEncodingException e) {
            throw new IllegalStateException(e);
        }
    }
}
