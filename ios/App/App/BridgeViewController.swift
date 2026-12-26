import Capacitor
import SwiftUI
import UIKit

/// App-local Capacitor plugins are not auto-discovered on iOS (unlike Android's
/// registerPlugin in MainActivity), so Main.storyboard instantiates this
/// subclass instead of CAPBridgeViewController and each plugin is registered
/// here, after the bridge exists but before the WebView loads the app.
class BridgeViewController: CAPBridgeViewController {

    /// How tall the page may be: the window less the keyboard. Nil until measured.
    private var roomAboveKeyboard: CGFloat?
    private var keyboardProbe: UIHostingController<KeyboardProbe>?
    private var webViewFrame: NSKeyValueObservation?

    override open func capacitorDidLoad() {
        paintLaunchBackground()
        bridge?.registerPluginInstance(VaultSsePlugin())
        bridge?.registerPluginInstance(WidgetBridgePlugin())
        bridge?.registerPluginInstance(SecureStorePlugin())
        bridge?.registerPluginInstance(DirectAccessPlugin())
        bridge?.registerPluginInstance(ContactsPlugin())
        bridge?.registerPluginInstance(ICloudPlugin())
        bridge?.registerPluginInstance(BillingBridgePlugin())
    }

    /// The web view IS this controller's view (Capacitor's loadView), and until
    /// the page paints its first frame the web view's own background is what
    /// shows. Capacitor makes that `systemBackground` when capacitor.config sets
    /// no colour: white in light mode, a white flash between the dark launch
    /// screen and the app. Paint it the launch screen's colour instead, so the
    /// launch screen simply continues until the page appears.
    ///
    /// LaunchBackground has a light and a dark appearance, matching the two
    /// Splash images, which a single capacitor.config colour cannot. Called from
    /// capacitorDidLoad: after the web view exists, before the page loads.
    private func paintLaunchBackground() {
        guard let launch = UIColor(named: "LaunchBackground") else { return }
        view.backgroundColor = launch
        webView?.isOpaque = false
        webView?.backgroundColor = launch
        webView?.scrollView.backgroundColor = launch
    }

    // MARK: Status bar

    /// Hidden on a phone on its side, where its height is missed, and nowhere
    /// else: an unfolded phone or an iPad has the room. The rule is
    /// src/native/statusBar.ts's, which keeps it for Android, but judged here by
    /// the window. The page has the keyboard taken out of its height, and just
    /// after an iPhone Duo unfolds it is told an orientation that is out of date.
    override var prefersStatusBarHidden: Bool {
        guard let size = view.window?.bounds.size else { return super.prefersStatusBarHidden }
        return size.width > size.height && size.height <= 500
    }

    override func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        // The window has its new size from inside the animation on.
        coordinator.animate(alongsideTransition: { [weak self] _ in
            self?.setNeedsStatusBarAppearanceUpdate()
        }, completion: { [weak self] _ in
            self?.setNeedsStatusBarAppearanceUpdate()
        })
    }

    // MARK: Keyboard

    /// Holds the web view above the keyboard, by the room SwiftUI finds there.
    ///
    /// Not by the keyboard's own reports, which is how the keyboard plugin does
    /// it (hence its resize: none in capacitor.config.ts). While an iPhone Duo
    /// unfolds with the keyboard up, some arrive with their axes swapped, some
    /// for the old window's width, and the last can be for the bar alone; from
    /// folded upright the true height is in none of them. dayGLANCE sizes its
    /// web view with SwiftUI, and it came out right there.
    ///
    /// The web view is this controller's view, so the probe cannot be inside it:
    /// it would shrink along with it. It lies behind it, in the window.
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        setNeedsStatusBarAppearanceUpdate()
        guard keyboardProbe == nil, let window = view.window else { return }
        let probe = UIHostingController(rootView: KeyboardProbe { [weak self] height in
            self?.roomAboveKeyboard = height
            self?.fitWebView()
        })
        probe.view.backgroundColor = .clear
        probe.view.isUserInteractionEnabled = false
        probe.view.accessibilityElementsHidden = true
        probe.view.frame = window.bounds
        probe.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        window.insertSubview(probe.view, at: 0)
        keyboardProbe = probe
        // The status bar plugin gives the web view the whole window again a
        // moment after every turn.
        webViewFrame = webView?.observe(\.frame) { [weak self] _, _ in self?.fitWebView() }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        fitWebView()
    }

    private func fitWebView() {
        guard let webView = webView, let window = webView.window, let room = roomAboveKeyboard else { return }
        let height = min(room, window.bounds.height) - webView.frame.minY
        guard height > 0, abs(height - webView.frame.height) > 1 else { return }
        NSLog("KeyboardFit: room %.0f of %.0f, web view %.0f -> %.0f",
              room, window.bounds.height, webView.frame.height, height)
        webView.frame.size.height = height
    }
}

/// An empty view that reports its height: the whole window's, less the keyboard.
/// Only the container's safe area is ignored; the page clears that itself.
private struct KeyboardProbe: View {
    let onHeight: (CGFloat) -> Void

    var body: some View {
        GeometryReader { room in
            Color.clear
                .onAppear { onHeight(room.size.height) }
                .onChange(of: room.size.height) { onHeight($0) }
        }
        .ignoresSafeArea(.container)
    }
}
