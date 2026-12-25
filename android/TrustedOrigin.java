package fm.freq.family.hybrid.dev;

import java.net.URI;
import java.util.Locale;

/** An exact-origin policy shared between navigation and media grants. */
final class TrustedOrigin {
    private final URI base;
    private final String scheme, host;
    private final int port;

    TrustedOrigin(String value) {
        base = URI.create(value);
        scheme = normalized(base.getScheme());
        host = normalized(base.getHost());
        port = effectivePort(base);
        String path = base.getPath();
        boolean loopback = "localhost".equals(host) || "127.0.0.1".equals(host);
        if (host == null || base.getRawUserInfo() != null || base.getRawQuery()!=null ||
                base.getRawFragment()!=null || !(path==null || path.isEmpty() || path.equals("/")) ||
                port<1 || port>65535 || !("https".equals(scheme) || ("http".equals(scheme) && loopback))) {
            throw new IllegalArgumentException("Expected HTTPS origin or explicit development loopback");
        }
    }

    String url() { return base.toString(); }
    boolean isLoopbackDevelopment() { return "http".equals(scheme); }
    boolean permits(String value) {
        if(value==null) return false;
        try {
            URI uri=URI.create(value);
            return uri.getRawUserInfo()==null && scheme.equals(normalized(uri.getScheme())) &&
                    host.equals(normalized(uri.getHost())) && port==effectivePort(uri);
        } catch(IllegalArgumentException error) { return false; }
    }
    private static String normalized(String v) {
        return v==null?null:v.toLowerCase(Locale.ROOT);
    }
    private static int effectivePort(URI uri) {
        return uri.getPort()!=-1?uri.getPort():"https".equals(normalized(uri.getScheme()))?443:80;
    }
}
