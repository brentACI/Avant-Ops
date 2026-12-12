import SwiftUI
import WebKit
import QuickLook
import UserNotifications

/// One HQ page in a tab: an in-app web view with the session cookie, pull to refresh, swipe back,
/// native alerts and confirms, downloads and PDFs in Quick Look, and links to other sites in Safari.
struct WebScreen: View {
    let tab: AppModel.Tab
    let start: String
    @StateObject private var web = WebController()
    @EnvironmentObject private var model: AppModel

    var body: some View {
        ZStack(alignment: .top) {
            WebViewHost(webView: web.webView)
            if web.loading && web.progress < 1 {
                ProgressView(value: web.progress)
                    .progressViewStyle(.linear)
                    .tint(.hqRed)
            }
            if let error = web.errorText {
                OfflineView(message: error) { web.retry(start) }
            }
        }
        .onAppear {
            web.loadIfNeeded(start)
            if let n = model.navigate, n.tab == tab { web.load(n.path) }
        }
        .onChange(of: model.navigate) { _, n in
            if let n, n.tab == tab { web.load(n.path) }
        }
    }
}

struct WebViewHost: UIViewRepresentable {
    let webView: WKWebView
    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

struct OfflineView: View {
    let message: String
    let retry: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "wifi.slash").font(.system(size: 40)).foregroundStyle(.secondary)
            Text("Can't reach Avant HQ").font(.headline)
            Text(message).font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
            Button("Try again", action: retry).buttonStyle(.borderedProminent)
            Text("Quick notes still work offline: they're sent when you're back online.")
                .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemBackground))
    }
}

/// Passes web messages on without keeping the controller alive (WebKit holds its handlers strongly).
@MainActor
final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: WebController?
    init(_ target: WebController) { self.target = target }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.handle(message)
    }
}

@MainActor
final class WebController: NSObject, ObservableObject {
    let webView: WKWebView
    @Published var loading = false
    @Published var progress = 0.0
    @Published var errorText: String?

    private var loaded = false
    private var observers: [NSKeyValueObservation] = []
    private var downloads: [ObjectIdentifier: URL] = [:]
    private var previewSource: PreviewSource?

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.applicationNameForUserAgent = "Mobile/15E148 \(HQConfig.userAgentTag)/\(HQConfig.shortVersion).\(HQConfig.build)"
        config.allowsInlineMediaPlayback = true
        let scripts = WKUserContentController()
        // Lets HQ's pages know they're in the app (window.AvantHQApp, and .native-app on <html> for styles).
        let js = """
        window.AvantHQApp = { native: true, platform: "ios", version: "\(HQConfig.appVersion)" };
        document.addEventListener("DOMContentLoaded", function () { document.documentElement.classList.add("native-app"); });
        """
        scripts.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController = scripts
        webView = WKWebView(frame: .zero, configuration: config)
        super.init()
        scripts.add(WeakScriptHandler(self), name: "hq")
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.isInspectable = true
        let refresh = UIRefreshControl()
        refresh.addTarget(self, action: #selector(pulled(_:)), for: .valueChanged)
        webView.scrollView.refreshControl = refresh
        observers.append(webView.observe(\.estimatedProgress, options: [.new]) { [weak self] view, _ in
            let p = view.estimatedProgress
            Task { @MainActor in self?.progress = p }
        })
        observers.append(webView.observe(\.isLoading, options: [.new]) { [weak self] view, _ in
            let l = view.isLoading
            Task { @MainActor in self?.loading = l }
        })
    }

    func loadIfNeeded(_ path: String) {
        guard !loaded else { return }
        loaded = true
        load(path)
    }

    func load(_ path: String) {
        errorText = nil
        webView.load(URLRequest(url: HQConfig.url(path)))
    }

    func retry(_ start: String) {
        errorText = nil
        if webView.url == nil { load(start) } else { webView.reload() }
    }

    @objc private func pulled(_ control: UIRefreshControl) {
        Task { await AppModel.shared.refresh() }
        webView.reload()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { control.endRefreshing() }
    }

    // MARK: Messages from HQ's pages (window.webkit.messageHandlers.hq)

    func handle(_ message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        switch type {
        case "print":
            printToPDF(title: body["title"] as? String)
        case "badge":
            if let n = body["count"] as? Int { AppModel.shared.setIconBadge(n) }
        default:
            break
        }
    }

    /// "Print / Save as PDF": lays the page out on Letter paper (its print styles apply) and opens it as a PDF.
    private func printToPDF(title: String?) {
        let renderer = UIPrintPageRenderer()
        renderer.addPrintFormatter(webView.viewPrintFormatter(), startingAtPageAt: 0)
        let paper = CGRect(x: 0, y: 0, width: 612, height: 792)
        renderer.setValue(NSValue(cgRect: paper), forKey: "paperRect")
        renderer.setValue(NSValue(cgRect: paper.insetBy(dx: 24, dy: 24)), forKey: "printableRect")
        let data = NSMutableData()
        UIGraphicsBeginPDFContextToData(data, paper, nil)
        renderer.prepare(forDrawingPages: NSRange(location: 0, length: renderer.numberOfPages))
        let bounds = UIGraphicsGetPDFContextBounds()
        for page in 0..<renderer.numberOfPages {
            UIGraphicsBeginPDFPage()
            renderer.drawPage(at: page, in: bounds)
        }
        UIGraphicsEndPDFContext()
        let name = (title ?? webView.title ?? "Avant HQ")
            .replacingOccurrences(of: "/", with: "-")
            .replacingOccurrences(of: " · Avant HQ", with: "")
        let url = Self.tempFile(named: "\(name).pdf")
        do {
            try (data as Data).write(to: url)
            preview(url)
        } catch {
            errorText = error.localizedDescription
        }
    }

    static func tempFile(named name: String) -> URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent(name.isEmpty ? "download" : name)
    }

    /// Quick Look: zoom, share, print, save to Files.
    func preview(_ url: URL) {
        let source = PreviewSource(url: url)
        previewSource = source
        let ql = QLPreviewController()
        ql.dataSource = source
        UIApplication.topViewController()?.present(ql, animated: true)
    }
}

final class PreviewSource: NSObject, QLPreviewControllerDataSource {
    let url: URL
    init(url: URL) { self.url = url }
    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem { url as NSURL }
}

extension UIApplication {
    @MainActor
    static func topViewController() -> UIViewController? {
        let scenes = shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        var top = scenes.flatMap(\.windows).first(where: \.isKeyWindow)?.rootViewController
        while let next = top?.presentedViewController { top = next }
        return top
    }
}

// MARK: Navigation

extension WebController: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = navigationAction.request.url else { return .cancel }
        let scheme = url.scheme?.lowercased() ?? ""
        if url.host == HQConfig.host && url.path == "/phone/signed-out" {
            AppModel.shared.signOutLocally("Your session ended. Sign in again.")
            return .cancel
        }
        if navigationAction.shouldPerformDownload { return .download }
        if ["about", "blob", "data"].contains(scheme) { return .allow }
        if ["mailto", "tel", "sms", "facetime", "maps"].contains(scheme) {
            await UIApplication.shared.open(url)
            return .cancel
        }
        if (scheme == "http" || scheme == "https") && url.host != HQConfig.host && navigationAction.targetFrame?.isMainFrame != false {
            // Other sites (Shopify, Drive, a vendor's site) open in Safari, so HQ stays where you left it.
            await UIApplication.shared.open(url)
            return .cancel
        }
        return .allow
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        let response = navigationResponse.response
        let disposition = ((response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition") ?? "").lowercased()
        if navigationResponse.isForMainFrame && (disposition.hasPrefix("attachment") || response.mimeType == "application/pdf" || !navigationResponse.canShowMIMEType) {
            return .download
        }
        return .allow
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        errorText = nil
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        show(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        show(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    private func show(_ error: Error) {
        let e = error as NSError
        if e.domain == NSURLErrorDomain && e.code == NSURLErrorCancelled { return }
        if e.domain == "WebKitErrorDomain" && (e.code == 102 || e.code == 204) { return } // handed to a download
        errorText = e.localizedDescription
    }
}

// MARK: Downloads (labels, statements, CSVs): open in Quick Look

extension WebController: WKDownloadDelegate {
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
        let url = Self.tempFile(named: suggestedFilename)
        downloads[ObjectIdentifier(download)] = url
        return url
    }

    func downloadDidFinish(_ download: WKDownload) {
        if let url = downloads.removeValue(forKey: ObjectIdentifier(download)) { preview(url) }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloads.removeValue(forKey: ObjectIdentifier(download))
        errorText = error.localizedDescription
    }
}

// MARK: New windows, alert(), confirm(), prompt()

extension WebController: WKUIDelegate {
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url {
            if url.host == HQConfig.host { webView.load(navigationAction.request) } else { UIApplication.shared.open(url) }
        }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in done.resume() })
            present(alert) { done.resume() }
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
        await withCheckedContinuation { (done: CheckedContinuation<Bool, Never>) in
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done.resume(returning: false) })
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in done.resume(returning: true) })
            present(alert) { done.resume(returning: false) }
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo) async -> String? {
        await withCheckedContinuation { (done: CheckedContinuation<String?, Never>) in
            let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
            alert.addTextField { $0.text = defaultText }
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done.resume(returning: nil) })
            alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in done.resume(returning: alert?.textFields?.first?.text) })
            present(alert) { done.resume(returning: nil) }
        }
    }

    /// When nothing can show the alert, answer for it (the page would wait forever).
    private func present(_ alert: UIAlertController, orElse fallback: () -> Void) {
        if let top = UIApplication.topViewController() {
            top.present(alert, animated: true)
        } else {
            fallback()
        }
    }
}
