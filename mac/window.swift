// The Agent Flow window: a native frame around the page that the background service serves.
// Changes to the page or the service need no build, only changes to this file do: node install.mjs --app
import AppKit
import WebKit

let home = URL(string: "http://127.0.0.1:4317/")!

final class App: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply {
    var window: NSWindow!, web: WKWebView!, tries = 0

    func applicationDidFinishLaunching(_ note: Notification) {
        menus()
        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "pickFolder")
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 820), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Agent Flow"
        // The title bar takes the colour of the page's own toolbar (--frame in style.css).
        let frame = NSColor(srgbRed: 0x26 / 255, green: 0x28 / 255, blue: 0x2c / 255, alpha: 1)
        window.appearance = NSAppearance(named: .darkAqua)
        window.titlebarAppearsTransparent = true
        window.backgroundColor = frame
        web.underPageBackgroundColor = frame
        window.minSize = NSSize(width: 420, height: 480)
        window.isReleasedWhenClosed = false
        window.contentView = web
        window.center()
        window.setFrameAutosaveName("main")
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(web)
        NSApp.activate(ignoringOtherApps: true)
        // Starts the service if it is not running. It does nothing to one that is.
        let start = Process()
        start.executableURL = URL(fileURLWithPath: "/bin/launchctl")
        start.arguments = ["kickstart", "gui/\(getuid())/local.agent-flow"]
        try? start.run()
        load()
    }
    // The work runs in the service, so closing the window stops nothing.
    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }

    @objc func load() { web.load(URLRequest(url: home, cachePolicy: .reloadIgnoringLocalCacheData)) }
    @objc func reload() { tries = 0; load() }
    @objc func bigger() { web.pageZoom = min(web.pageZoom + 0.1, 2) }
    @objc func smaller() { web.pageZoom = max(web.pageZoom - 0.1, 0.6) }
    @objc func actual() { web.pageZoom = 1 }

    func webView(_ web: WKWebView, didFinish nav: WKNavigation!) { if web.url?.host == home.host { tries = 0 } }
    func webViewWebContentProcessDidTerminate(_ web: WKWebView) { load() }
    func webView(_ web: WKWebView, didFailProvisionalNavigation nav: WKNavigation!, withError error: Error) {
        guard (error as NSError).code != NSURLErrorCancelled else { return }
        tries += 1
        if tries < 20 { return DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.load() } }
        let alert = NSAlert()
        alert.messageText = "The background service is not answering"
        alert.informativeText = "See data/service.log for the reason, or open install.command again."
        alert.addButton(withTitle: "Try Again")
        alert.addButton(withTitle: "Close")
        if alert.runModal() == .alertFirstButtonReturn { reload() } else { NSApp.terminate(nil) }
    }

    // Only the app's own page opens in this window. Links go to the default browser.
    func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if (url.host == home.host && url.port == home.port) || url.scheme == "about" || url.scheme == "blob" { return decisionHandler(.allow) }
        outside(url)
        decisionHandler(.cancel)
    }
    func webView(_ web: WKWebView, createWebViewWith config: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { outside(url) }
        return nil
    }
    func outside(_ url: URL) { if ["http", "https"].contains(url.scheme) { NSWorkspace.shared.open(url) } }

    func webView(_ web: WKWebView, runJavaScriptAlertPanelWithMessage text: String, initiatedByFrame frame: WKFrameInfo, completionHandler done: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = text
        alert.beginSheetModal(for: window) { _ in done() }
    }
    func webView(_ web: WKWebView, runJavaScriptConfirmPanelWithMessage text: String, initiatedByFrame frame: WKFrameInfo, completionHandler done: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = text
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { done($0 == .alertFirstButtonReturn) }
    }
    func webView(_ web: WKWebView, runOpenPanelWith options: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler done: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = options.allowsMultipleSelection
        panel.canChooseDirectories = options.allowsDirectories
        panel.beginSheetModal(for: window) { done($0 == .OK ? panel.urls : nil) }
    }

    // The page asks for a folder and gets its path, or nothing when the person cancels.
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == home.host else { return reply(nil, "not allowed") }
        let panel = NSOpenPanel(), start = ((message.body as? String ?? "") as NSString).expandingTildeInPath
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = true
        panel.prompt = "Choose"
        panel.message = "Choose the project folder, or make a new one"
        if start.hasPrefix("/") { panel.directoryURL = URL(fileURLWithPath: start) }
        panel.beginSheetModal(for: window) { reply($0 == .OK ? panel.url?.path : nil, nil) }
    }

    // Without an Edit menu, copy, paste and undo keys do not work in the page.
    func menus() {
        let bar = NSMenu()
        func menu(_ title: String, _ items: [(String, Selector, String)?]) -> NSMenu {
            let m = NSMenu(title: title)
            for i in items { if let i = i { m.addItem(withTitle: i.0, action: i.1, keyEquivalent: i.2) } else { m.addItem(.separator()) } }
            let top = NSMenuItem()
            top.submenu = m
            bar.addItem(top)
            return m
        }
        _ = menu("Agent Flow", [("Hide Agent Flow", #selector(NSApplication.hide(_:)), "h"), nil, ("Quit Agent Flow (work goes on)", #selector(NSApplication.terminate(_:)), "q")])
        _ = menu("Edit", [("Undo", Selector(("undo:")), "z"), ("Redo", Selector(("redo:")), "Z"), nil, ("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"), ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")])
        _ = menu("View", [("Reload", #selector(reload), "r"), nil, ("Zoom In", #selector(bigger), "+"), ("Zoom Out", #selector(smaller), "-"), ("Actual Size", #selector(actual), "0")])
        NSApp.windowsMenu = menu("Window", [("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), ("Close Window", #selector(NSWindow.performClose(_:)), "w")])
        NSApp.mainMenu = bar
    }
}

let app = NSApplication.shared, delegate = App()
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
