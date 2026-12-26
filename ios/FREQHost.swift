import UIKit
import WebKit
import AVFAudio

// Standalone development host for the SAME FREQ website and backend.
// No native bridge, no API keys, no arbitrary navigation. This is hybrid,
// not a replacement of Expo Exact's renderer or a distribution build.
struct Origin {
    let url: URL
    init?(_ raw: String) {
        guard let parts=URLComponents(string:raw), let scheme=parts.scheme,
              let host=parts.host, !host.isEmpty, parts.user==nil, parts.password==nil,
              parts.port.map({(1...65535).contains($0)}) ?? true,
              (parts.path.isEmpty || parts.path=="/"), parts.query==nil, parts.fragment==nil,
              scheme=="https" || (scheme=="http" && ["127.0.0.1","localhost","::1"].contains(host)),
              let value=parts.url else { return nil }
        #if !targetEnvironment(simulator)
        guard scheme=="https" else {return nil}
        #endif
        url=value
    }
    var port: Int {url.port ?? (url.scheme=="https" ? 443:80)}
    func allows(_ value: URL?) -> Bool {
        guard let value else {return false}
        return value.scheme==url.scheme && value.host==url.host &&
          (value.port ?? (value.scheme=="https" ? 443:80))==port &&
          value.user==nil && value.password==nil
    }
    func allows(_ value: WKSecurityOrigin) -> Bool {
        let p=value.port==0 ? (value.protocol=="https" ? 443:80) : value.port
        return value.protocol==url.scheme && value.host==url.host && p==port
    }
}

final class RadioController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    private let origin: Origin
    private var web: WKWebView!
    private let loading=UIActivityIndicatorView(style:.large)
    private let errorLabel=UILabel()
    private let retry=UIButton(type:.system)
    private var initial=true

    init(origin: Origin) {self.origin=origin; super.init(nibName:nil,bundle:nil)}
    required init?(coder:NSCoder){fatalError("Programmatic host")}

    override var preferredStatusBarStyle:UIStatusBarStyle{.lightContent}
    override func viewDidLoad(){
        super.viewDidLoad()
        view.backgroundColor = .black
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback=true
        config.defaultWebpagePreferences.allowsContentJavaScript=true
        // Audio starts after the user's actual Play control. No injected
        // scripts, cookies, credentials, or native web messages.
        config.mediaTypesRequiringUserActionForPlayback = .all
        web=WKWebView(frame:.zero, configuration:config)
        web.navigationDelegate=self; web.uiDelegate=self
        web.translatesAutoresizingMaskIntoConstraints=false
        web.backgroundColor = .black; web.isOpaque=false
        web.scrollView.backgroundColor = .black
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsBackForwardNavigationGestures=false
        view.addSubview(web)
        // The status/home area stays native black; the web client's bottom
        // navigation is within the viewport, not under the home indicator.
        NSLayoutConstraint.activate([
           web.topAnchor.constraint(equalTo:view.safeAreaLayoutGuide.topAnchor),
           web.bottomAnchor.constraint(equalTo:view.safeAreaLayoutGuide.bottomAnchor),
           web.leadingAnchor.constraint(equalTo:view.safeAreaLayoutGuide.leadingAnchor),
           web.trailingAnchor.constraint(equalTo:view.safeAreaLayoutGuide.trailingAnchor)
        ])
        loading.color = .white; loading.translatesAutoresizingMaskIntoConstraints=false
        view.addSubview(loading)
        NSLayoutConstraint.activate([loading.centerXAnchor.constraint(equalTo:view.centerXAnchor),loading.centerYAnchor.constraint(equalTo:view.centerYAnchor)])
        errorLabel.numberOfLines=0; errorLabel.textAlignment = .center
        errorLabel.textColor=UIColor(white:0.83,alpha:1)
        errorLabel.font = .preferredFont(forTextStyle:.body)
        errorLabel.translatesAutoresizingMaskIntoConstraints=false
        retry.setTitle("Retry",for:.normal); retry.tintColor=UIColor(red:1,green:0.53,blue:0.06,alpha:1)
        retry.addTarget(self,action:#selector(loadRadio),for:.touchUpInside)
        let stack=UIStackView(arrangedSubviews:[errorLabel,retry])
        stack.axis = .vertical; stack.spacing=16; stack.alignment = .fill
        stack.translatesAutoresizingMaskIntoConstraints=false
        view.addSubview(stack)
        NSLayoutConstraint.activate([stack.centerYAnchor.constraint(equalTo:view.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo:view.safeAreaLayoutGuide.leadingAnchor,constant:32),
            stack.trailingAnchor.constraint(equalTo:view.safeAreaLayoutGuide.trailingAnchor,constant:-32)])
        loadRadio()
    }
    @objc private func loadRadio(){
        errorLabel.isHidden=true; retry.isHidden=true
        web.isHidden=false;web.accessibilityElementsHidden=false
        loading.startAnimating()
        web.load(URLRequest(url:origin.url,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:25))
    }
    private func failed(){
        loading.stopAnimating()
        suspendPrivateMedia()
        web.isHidden=true;web.accessibilityElementsHidden=true
        errorLabel.text="FREQ. is unavailable. Check the configured server and try again."
        errorLabel.isHidden=false; retry.isHidden=false
    }
    func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!){
        loading.stopAnimating(); errorLabel.isHidden=true; retry.isHidden=true
        webView.isHidden=false;webView.accessibilityElementsHidden=false
        #if targetEnvironment(simulator)
        if initial && origin.url.host=="127.0.0.1" && origin.port==4187 &&
           ProcessInfo.processInfo.arguments.contains("--fixture-playback-smoke") {
            DispatchQueue.main.asyncAfter(deadline:.now()+2) { [weak self] in self?.fixturePlayback() }
        }
        #endif
        initial=false
    }

    #if targetEnvironment(simulator)
    private func fixturePlayback() {
        // Same visible button and volume control as the listener; no secret
        // or media data is returned, no gesture policy is disabled.
        let script="""
        (()=>{const gain=document.querySelector('[data-ui=level]');
        const play=document.querySelector('[data-ui=play]');
        if(!gain||!play)return false;
        gain.value='0';gain.dispatchEvent(new Event('input'));play.click();return true;})()
        """
        web.evaluateJavaScript(script){ [weak self] value,error in
            guard let self, error==nil, (value as? Bool)==true else{NSLog("FREQFixturePlayback: FAIL button");return}
            DispatchQueue.main.asyncAfter(deadline:.now()+3) {
                self.web.evaluateJavaScript("document.querySelector('[data-ui=elapsed]')?.textContent"){
                    value,error in
                    let text=value as? String ?? "0:00"
                    let success=error==nil && text != "0:00" && !text.isEmpty
                    NSLog("FREQFixturePlayback: %@",success ? "PASS advanced time":"FAIL playback not advanced")
                    self.web.evaluateJavaScript("if(document.querySelector('[data-ui=play]')?.getAttribute('aria-pressed')==='true')document.querySelector('[data-ui=play]').click()",completionHandler:nil)
                }
            }
        }
    }
    #endif
    func notifyPrivateLifecycle(active:Bool) {
        guard let web, origin.allows(web.url) else { return }
        // Fixed lifecycle signals, never a token or general native bridge.
        let event=active ? "freq-host-active" : "freq-host-background"
        web.evaluateJavaScript("window.dispatchEvent(new Event('\(event)'))",completionHandler:nil)
    }
    func suspendPrivateMedia() {
        guard let web, origin.allows(web.url) else { return }
        // Fixed lifecycle event only, never a general native bridge. Do not
        // trigger it on permission prompts; genuine background entry only.
        web.evaluateJavaScript("window.dispatchEvent(new Event('freq-host-hidden'))",completionHandler:nil)
        // The web process may already be suspended or busy. Also request
        // native capture termination and pause (not an automatic resume).
        web.setMicrophoneCaptureState(.none,completionHandler:nil)
        web.pauseAllMediaPlayback(completionHandler:nil)
    }
    func webView(_ webView:WKWebView,didFail navigation:WKNavigation!,withError error:Error){if (error as NSError).code != NSURLErrorCancelled {failed()}}
    func webView(_ webView:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error){if (error as NSError).code != NSURLErrorCancelled {failed()}}
    func webViewWebContentProcessDidTerminate(_ webView:WKWebView){failed()}
    func webView(_ webView:WKWebView,decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void){
        decisionHandler(origin.allows(action.request.url) ? .allow : .cancel)
    }
    func webView(_ webView:WKWebView,decidePolicyFor response:WKNavigationResponse,decisionHandler:@escaping(WKNavigationResponsePolicy)->Void){
        guard origin.allows(response.response.url), response.canShowMIMEType else {decisionHandler(.cancel);return}
        if response.isForMainFrame, let http=response.response as? HTTPURLResponse, http.statusCode>=400 {decisionHandler(.cancel);failed();return}
        decisionHandler(.allow)
    }
    func webView(_ webView:WKWebView,createWebViewWith configuration:WKWebViewConfiguration,for action:WKNavigationAction,windowFeatures:WKWindowFeatures)->WKWebView? {
        if action.targetFrame==nil && origin.allows(action.request.url){webView.load(action.request)}
        return nil
    }
    func webView(_ webView:WKWebView,requestMediaCapturePermissionFor source:WKSecurityOrigin,initiatedByFrame frame:WKFrameInfo,type:WKMediaCaptureType,decisionHandler:@escaping(WKPermissionDecision)->Void){
        // The OS/webview asks the listener. Camera and foreign frames never
        // receive a grant. No background recording or automatic microphone.
        decisionHandler(type == .microphone && frame.isMainFrame && origin.allows(source) &&
                        UIApplication.shared.applicationState == .active ? .prompt:.deny)
    }
    func webView(_ webView:WKWebView,runJavaScriptConfirmPanelWithMessage message:String,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping(Bool)->Void){
        guard frame.isMainFrame && origin.allows(frame.request.url) && presentedViewController==nil else{completionHandler(false);return}
        let alert=UIAlertController(title:nil,message:String(message.prefix(300)),preferredStyle:.alert)
        alert.addAction(UIAlertAction(title:"Cancel",style:.cancel){_ in completionHandler(false)})
        alert.addAction(UIAlertAction(title:"Continue",style:.default){_ in completionHandler(true)})
        present(alert,animated:true)
    }
    func webView(_ webView:WKWebView,runJavaScriptAlertPanelWithMessage message:String,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping()->Void){
        guard frame.isMainFrame && origin.allows(frame.request.url) && presentedViewController==nil else{completionHandler();return}
        let alert=UIAlertController(title:nil,message:String(message.prefix(300)),preferredStyle:.alert)
        alert.addAction(UIAlertAction(title:"OK",style:.default){_ in completionHandler()})
        present(alert,animated:true)
    }
}

@main final class AppDelegate:UIResponder,UIApplicationDelegate{
    var window:UIWindow?
    @objc private func interrupted(_ note:Notification){
        guard let value=note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              AVAudioSession.InterruptionType(rawValue:value) == .began else{return}
        DispatchQueue.main.async{[weak self] in (self?.window?.rootViewController as? RadioController)?.suspendPrivateMedia()}
    }
    @objc private func routeChanged(_ note:Notification){
        guard let value=note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
              AVAudioSession.RouteChangeReason(rawValue:value) == .oldDeviceUnavailable else{return}
        DispatchQueue.main.async{[weak self] in (self?.window?.rootViewController as? RadioController)?.suspendPrivateMedia()}
    }
    func applicationDidEnterBackground(_ application:UIApplication) {
        let controller=window?.rootViewController as? RadioController
        controller?.suspendPrivateMedia();controller?.notifyPrivateLifecycle(active:false)
    }
    func applicationDidBecomeActive(_ application:UIApplication) {
        (window?.rootViewController as? RadioController)?.notifyPrivateLifecycle(active:true)
    }
    func application(_ application:UIApplication,didFinishLaunchingWithOptions options:[UIApplication.LaunchOptionsKey:Any]?=nil)->Bool{
        let window=UIWindow(frame:UIScreen.main.bounds)
        guard let raw=Bundle.main.object(forInfoDictionaryKey:"FREQOrigin") as? String,
              let origin=Origin(raw) else{
            let controller=UIViewController();controller.view.backgroundColor = .black
            let label=UILabel();label.text="FREQ. requires a trusted HTTPS or simulator-local origin."
            label.textColor = .white;label.numberOfLines=0;label.textAlignment = .center
            label.translatesAutoresizingMaskIntoConstraints=false;controller.view.addSubview(label)
            NSLayoutConstraint.activate([label.centerXAnchor.constraint(equalTo:controller.view.centerXAnchor),label.centerYAnchor.constraint(equalTo:controller.view.centerYAnchor),label.widthAnchor.constraint(lessThanOrEqualTo:controller.view.widthAnchor,multiplier:0.8)])
            window.rootViewController=controller;window.makeKeyAndVisible();self.window=window;return true
        }
        window.rootViewController=RadioController(origin:origin)
        window.makeKeyAndVisible();self.window=window
        // WebKit owns the audio session. Observe interruptions and output
        // loss without replacing the system's session category/focus policy.
        NotificationCenter.default.addObserver(self,selector:#selector(interrupted(_:)),name:AVAudioSession.interruptionNotification,object:nil)
        NotificationCenter.default.addObserver(self,selector:#selector(routeChanged(_:)),name:AVAudioSession.routeChangeNotification,object:nil)
        return true
    }
}
