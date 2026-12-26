package fm.freq.family.hybrid.dev;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioManager;
import android.content.pm.PackageManager;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.graphics.Insets;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JsResult;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Standalone development hybrid host, not Expo Go or a pure Exact native
 * renderer. The same FREQ web client owns recording and playback semantics.
 */
public final class FREQHostActivity extends Activity {
    private static final int MICROPHONE_REQUEST = 57;
    private TrustedOrigin origin;
    private FrameLayout content;
    private WebView web;
    private LinearLayout errorPanel;
    private TextView errorText;
    private PermissionRequest pending;
    private AlertDialog micDialog;
    // Keep a cancelled OS prompt in flight until its actual callback arrives;
    // otherwise that callback may grant a later, unrelated WebView request.
    private boolean runtimePrompt, mainFailed, foreground, grantOnResume, routeReceiverRegistered;
    private final BroadcastReceiver routeReceiver=new BroadcastReceiver(){
        @Override public void onReceive(Context context,Intent intent){
            if(AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())){
                denyMic();
                suspendPrivateMedia();
            }
        }
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(Color.BLACK);
        getWindow().setNavigationBarColor(Color.BLACK);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        if (Build.VERSION.SDK_INT>=29) getWindow().setNavigationBarContrastEnforced(false);
        content=new FrameLayout(this);
        content.setBackgroundColor(Color.BLACK);
        if (Build.VERSION.SDK_INT>=30) {
            getWindow().setDecorFitsSystemWindows(false);
            content.setOnApplyWindowInsetsListener((view,insets)->{
                Insets bars=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
                Insets ime=insets.getInsets(WindowInsets.Type.ime());
                view.setPadding(bars.left,bars.top,bars.right,Math.max(bars.bottom,ime.bottom));
                return insets;
            });
        } else {
            content.setFitsSystemWindows(true);
        }
        setContentView(content);
        try {
            ApplicationInfo info=getPackageManager().getApplicationInfo(getPackageName(),PackageManager.GET_META_DATA);
            origin=new TrustedOrigin(info.metaData.getString("fm.freq.ORIGIN"));
        } catch (Exception error) {
            createErrorPanel();
            showError("A trusted FREQ origin is required.");
            return;
        }
        createErrorPanel();
        createWeb();
        load();
    }

    private void createErrorPanel() {
        errorPanel=new LinearLayout(this);
        errorPanel.setOrientation(LinearLayout.VERTICAL);
        errorPanel.setGravity(Gravity.CENTER);
        errorPanel.setPadding(dp(28),dp(24),dp(28),dp(24));
        errorPanel.setBackgroundColor(Color.BLACK);
        TextView title=new TextView(this);
        title.setText("FREQ.");
        title.setTextSize(32);
        title.setTypeface(android.graphics.Typeface.DEFAULT,android.graphics.Typeface.BOLD_ITALIC);
        title.setTextColor(Color.WHITE);
        title.setGravity(Gravity.CENTER);
        errorPanel.addView(title);
        errorText=new TextView(this);
        errorText.setTextColor(0xFFBBBBBB);
        errorText.setTextSize(16);
        errorText.setGravity(Gravity.CENTER);
        errorText.setPadding(0,dp(12),0,dp(20));
        errorPanel.addView(errorText);
        Button retry=new Button(this);
        retry.setText("Retry");
        retry.setAllCaps(false);
        retry.setOnClickListener(v->{if(origin!=null){if(web==null)createWeb();load();}});
        errorPanel.addView(retry);
        FrameLayout.LayoutParams panel=new FrameLayout.LayoutParams(-1,-1);
        content.addView(errorPanel,panel);
        errorPanel.setVisibility(View.GONE);
    }

    private void createWeb() {
        web=new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s=web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSafeBrowsingEnabled(true);
        WebView.setWebContentsDebuggingEnabled(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req) {
                return !origin.permits(req.getUrl().toString());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v,String url) {
                return !origin.permits(url);
            }
            @Override public void onPageStarted(WebView v,String url,android.graphics.Bitmap favicon) {
                if(!origin.permits(url)){v.stopLoading();showError("Blocked an untrusted destination.");return;}
                mainFailed=false;
            }
            @Override public void onPageFinished(WebView v,String url) {
                if(origin.permits(url)&&!mainFailed){
                    v.setVisibility(View.VISIBLE);
                    v.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
                    errorPanel.setVisibility(View.GONE);
                }
            }
            @Override public void onReceivedError(WebView v,WebResourceRequest r,WebResourceError error) {
                if(r.isForMainFrame())showConnectionError();
            }
            @Override public void onReceivedHttpError(WebView v,WebResourceRequest r,WebResourceResponse resp) {
                if(r.isForMainFrame()&&resp.getStatusCode()>=400)showConnectionError();
            }
            @Override public void onReceivedSslError(WebView v,android.webkit.SslErrorHandler handler,android.net.http.SslError error) {
                handler.cancel();showError("The server's HTTPS connection could not be verified.");
            }
            @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail detail) {
                denyMic();
                content.removeView(v);v.destroy();web=null;
                showError("The radio session closed. Retry to reopen FREQ.");
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(()->prepareMicrophone(request));
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                runOnUiThread(()->{
                    if(pending==request){pending=null;grantOnResume=false;dismissMicDialog();}
                });
            }
            @Override public void onGeolocationPermissionsShowPrompt(String url,GeolocationPermissions.Callback callback) {
                callback.invoke(url,false,false);
            }
            @Override public boolean onJsAlert(WebView v,String url,String message,JsResult result) {
                if(!origin.permits(url)||isFinishing()){result.cancel();return true;}
                AlertDialog dialog=new AlertDialog.Builder(FREQHostActivity.this)
                        .setMessage(limit(message)).setPositiveButton("OK",(d,b)->result.confirm())
                        .setOnCancelListener(d->result.cancel()).create();
                dialog.show();return true;
            }
            @Override public boolean onJsConfirm(WebView v,String url,String message,JsResult result) {
                if(!origin.permits(url)||isFinishing()){result.cancel();return true;}
                new AlertDialog.Builder(FREQHostActivity.this)
                        .setMessage(limit(message)).setPositiveButton("Continue",(d,b)->result.confirm())
                        .setNegativeButton("Cancel",(d,b)->result.cancel())
                        .setOnCancelListener(d->result.cancel()).show();
                return true;
            }
        });
        content.addView(web,0,new FrameLayout.LayoutParams(-1,-1));
    }

    private void load() {
        mainFailed=false;
        errorPanel.setVisibility(View.GONE);
        web.setVisibility(View.VISIBLE);
        web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        web.loadUrl(origin.url());
    }
    private void showConnectionError() {
        showError(origin.isLoopbackDevelopment()
                ? "The local radio server is not reachable. Connect USB, start FREQ on your Mac and run adb reverse tcp:8000 tcp:8000."
                : "The FREQ server could not be reached. Check your connection and retry.");
    }
    private void showError(String message) {
        mainFailed=true;denyMic();suspendPrivateMedia();
        if(web!=null){
            web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            web.setVisibility(View.INVISIBLE);
        }
        errorText.setText(message);errorPanel.setVisibility(View.VISIBLE);
    }
    private static String limit(String text){return text.substring(0,Math.min(text.length(),300));}

    private boolean onlyTrustedAudio(PermissionRequest r) {
        String[] resources=r.getResources();
        return web!=null && origin.permits(web.getUrl()) &&
            origin.permits(r.getOrigin().toString()) && resources.length==1 &&
            PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resources[0]);
    }
    private void prepareMicrophone(PermissionRequest request) {
        if(isFinishing()||!foreground||runtimePrompt||pending!=null||!onlyTrustedAudio(request)) {
            request.deny();return;
        }
        pending=request;
        micDialog=new AlertDialog.Builder(this)
            .setTitle("Allow microphone for FREQ?")
            .setMessage("Record only the voice drop or private reply you choose. Nothing uploads until you share.")
            .setPositiveButton("Allow",(d,b)->{
                if(pending!=request||!onlyTrustedAudio(request)){denyMic();return;}
                if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED){
                    grantMic();
                } else {
                    runtimePrompt=true;
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},MICROPHONE_REQUEST);
                }
            })
            .setNegativeButton("Don't allow",(d,b)->denyMic())
            .setOnCancelListener(d->denyMic()).create();
        micDialog.show();
    }
    private void grantMic(){
        PermissionRequest r=pending;pending=null;grantOnResume=false;dismissMicDialog();
        if(r==null)return;
        if(foreground&&!mainFailed&&onlyTrustedAudio(r))r.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        else r.deny();
    }
    private void denyMic(){
        PermissionRequest r=pending;pending=null;grantOnResume=false;dismissMicDialog();
        if(r!=null)r.deny();
    }
    private void dismissMicDialog(){
        if(micDialog!=null){micDialog.dismiss();micDialog=null;}
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] result){
        super.onRequestPermissionsResult(code,permissions,result);
        if(code!=MICROPHONE_REQUEST)return;
        runtimePrompt=false;
        if(pending==null)return;
        if(result.length==1&&result[0]==PackageManager.PERMISSION_GRANTED){
            // Android can deliver the permission result before onResume.
            if(foreground)grantMic();else grantOnResume=true;
        }else denyMic();
    }
    private void notifyPrivateLifecycle(boolean active){
        if(web!=null&&origin!=null&&origin.permits(web.getUrl())){
            String event=active?"freq-host-active":"freq-host-background";
            web.evaluateJavascript("window.dispatchEvent(new Event('"+event+"'))",null);
        }
    }
    private void suspendPrivateMedia(){
        if(web!=null&&origin!=null&&origin.permits(web.getUrl()))
            web.evaluateJavascript("window.dispatchEvent(new Event('freq-host-hidden'))",null);
    }
    @Override protected void onStart(){
        super.onStart();
        IntentFilter filter=new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        if(Build.VERSION.SDK_INT>=33)registerReceiver(routeReceiver,filter,Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(routeReceiver,filter);
        routeReceiverRegistered=true;
    }
    @Override protected void onPause(){
        foreground=false;
        // The runtime microphone prompt can briefly pause an Activity.
        // Genuine background entry always revokes the request in onStop.
        if(!runtimePrompt){denyMic();suspendPrivateMedia();if(web!=null)web.onPause();}
        super.onPause();
    }
    @Override protected void onResume(){
        super.onResume();foreground=true;
        if(web!=null)web.onResume();
        if(grantOnResume)grantMic();
        notifyPrivateLifecycle(true);
    }
    @Override protected void onStop(){
        notifyPrivateLifecycle(false);denyMic();suspendPrivateMedia();if(web!=null)web.onPause();
        if(routeReceiverRegistered){unregisterReceiver(routeReceiver);routeReceiverRegistered=false;}
        super.onStop();
    }
    @Override protected void onDestroy(){
        denyMic();
        if(web!=null){web.stopLoading();content.removeView(web);web.destroy();web=null;}
        super.onDestroy();
    }
    @Override public void onBackPressed(){
        if(web==null||!origin.permits(web.getUrl())){finish();return;}
        // Only a fixed, trusted UI action; no generic JavaScript/native bridge.
        web.evaluateJavascript("(function(){const d=document.querySelector('dialog[open]'); if(!d)return false; if(typeof d.requestClose==='function')d.requestClose();else d.dispatchEvent(new Event('cancel',{cancelable:true}));return true;})()",
            value->{if(!"true".equals(value)){if(web!=null&&web.canGoBack())web.goBack();else finish();}});
    }
    private int dp(int value){return Math.round(value*getResources().getDisplayMetrics().density);}
}
