import Cocoa
import SafariServices

final class AppDelegate: NSObject, NSApplicationDelegate {
    private var window: NSWindow?
    private let statusLabel = NSTextField(labelWithString: "Checking extension status...")
    private let extensionID = "local.minhocean.ytvolumefix.Extension"
    private let repoURL = "https://github.com/oceanondawave/yt-safari-volume-fix"

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        buildWindow()
        refreshExtensionState()
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        refreshExtensionState()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    private func buildMenu() {
        let mainMenu = NSMenu()
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Quit YouTube Volume Fix", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu
        NSApp.mainMenu = mainMenu
    }

    private func buildWindow() {
        let win = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 500, height: 260),
            styleMask: [.titled, .closable, .miniaturizable],
            backing: .buffered,
            defer: false
        )
        win.title = "YouTube Volume Fix"
        win.center()

        let contentView = NSView(frame: win.contentView!.bounds)
        contentView.autoresizingMask = [.width, .height]

        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false

        let title = NSTextField(labelWithString: "YouTube Volume Fix for Safari")
        title.font = NSFont.systemFont(ofSize: 20, weight: .semibold)

        statusLabel.font = NSFont.systemFont(ofSize: 13, weight: .medium)
        statusLabel.textColor = .secondaryLabelColor

        let instructions = NSTextField(wrappingLabelWithString:
            "How to enable:\n" +
            "1. Click \"Open Safari Extensions Settings\" below.\n" +
            "2. Check \"YouTube Volume Fix\".\n\n" +
            "How to disable or remove later:\n" +
            "• Toggle it off from the Safari toolbar icon, or\n" +
            "• Uncheck it in Safari › Settings › Extensions, or\n" +
            "• Delete /Applications/YouTube Volume Fix.app."
        )
        instructions.font = NSFont.systemFont(ofSize: 12.5)
        instructions.maximumNumberOfLines = 0

        let buttonRow = NSStackView()
        buttonRow.orientation = .horizontal
        buttonRow.spacing = 10

        let openPrefsBtn = NSButton(title: "Open Safari Extensions Settings", target: self, action: #selector(openExtensionSettings))
        openPrefsBtn.bezelStyle = .rounded
        openPrefsBtn.keyEquivalent = "\r"

        let starBtn = NSButton(title: "★ Star on GitHub", target: self, action: #selector(openGitHubRepo))
        starBtn.bezelStyle = .rounded

        let quitBtn = NSButton(title: "Quit", target: self, action: #selector(quitApp))
        quitBtn.bezelStyle = .rounded

        buttonRow.addArrangedSubview(openPrefsBtn)
        buttonRow.addArrangedSubview(starBtn)
        buttonRow.addArrangedSubview(quitBtn)

        stack.addArrangedSubview(title)
        stack.addArrangedSubview(statusLabel)
        stack.addArrangedSubview(instructions)
        stack.addArrangedSubview(buttonRow)

        contentView.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -24),
            stack.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 22),
            instructions.widthAnchor.constraint(equalToConstant: 452),
        ])

        win.contentView = contentView
        win.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        self.window = win
    }

    private func refreshExtensionState() {
        SFSafariExtensionManager.getStateOfSafariExtension(withIdentifier: extensionID) { [weak self] state, error in
            DispatchQueue.main.async {
                guard let self = self else { return }
                if let error = error {
                    self.statusLabel.stringValue = "Safari Extension Status: Unknown (\(error.localizedDescription))"
                    self.statusLabel.textColor = .systemOrange
                    return
                }
                if state?.isEnabled == true {
                    self.statusLabel.stringValue = "Safari Extension Status: Enabled"
                    self.statusLabel.textColor = .systemGreen
                } else {
                    self.statusLabel.stringValue = "Safari Extension Status: Disabled"
                    self.statusLabel.textColor = .systemOrange
                }
            }
        }
    }

    @objc private func openExtensionSettings() {
        SFSafariApplication.showPreferencesForExtension(withIdentifier: extensionID) { [weak self] error in
            DispatchQueue.main.async {
                if let error = error {
                    let alert = NSAlert()
                    alert.messageText = "Could not open Safari Extensions Settings"
                    alert.informativeText = "Open Safari › Settings › Extensions and enable YouTube Volume Fix.\n(\(error.localizedDescription))"
                    alert.runModal()
                }
                self?.refreshExtensionState()
            }
        }
    }

    @objc private func openGitHubRepo() {
        if let url = URL(string: repoURL) {
            NSWorkspace.shared.open(url)
        }
    }

    @objc private func quitApp() {
        NSApp.terminate(nil)
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
