package fm.freq.family.hybrid.dev;
public final class TrustedOriginTest {
    private static void check(boolean value) { if(!value)throw new AssertionError("Origin policy failed"); }
    private static void rejects(String v) {
        try {new TrustedOrigin(v);throw new AssertionError("Unsafe origin accepted");}
        catch(IllegalArgumentException expected){}
    }
    public static void main(String[] args){
        TrustedOrigin dev=new TrustedOrigin("http://localhost:8000");
        check(dev.isLoopbackDevelopment()&&dev.permits("http://localhost:8000/#invite"));
        check(!dev.permits("http://127.0.0.1:8000/")&&!dev.permits("http://localhost:8001/"));
        check(!dev.permits("http://localhost:8000@evil.test/")&&!dev.permits("https://localhost:8000/"));
        check(!dev.permits("file:///data/local.txt")&&!dev.permits("javascript:alert(1)"));
        TrustedOrigin hosted=new TrustedOrigin("https://radio.example.invalid");
        check(!hosted.isLoopbackDevelopment()&&hosted.permits("https://radio.example.invalid:443/?x=1"));
        check(!hosted.permits("https://evil.radio.example.invalid/")&&!hosted.permits("http://radio.example.invalid/"));
        check(!hosted.permits("https://user@radio.example.invalid/")&&!hosted.permits("https://radio.example.invalid:8443/"));
        rejects("http://192.168.1.4:8000");
        rejects("http://10.0.2.2:8000");
        rejects("https://user:secret@radio.example.invalid");
        rejects("https://radio.example.invalid/path");
        rejects("https://radio.example.invalid/?secret=1");
        rejects("https://radio.example.invalid#token");
        System.out.println("Trusted origin checks PASS");
    }
}
