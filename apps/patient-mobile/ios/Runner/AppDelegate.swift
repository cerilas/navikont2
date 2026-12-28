import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "NavikontSystemUI") {
      registrar.register(SystemBarFactory(registrar.messenger()), withId: "navikont/bar")
      SystemAlert.shared.attach(registrar.messenger())
    }
  }
}

// MARK: - System bars

/// Plain UIKit bars. From iOS 26 on the system draws them with Liquid Glass and adapts them to
/// Reduce Transparency, Increase Contrast and Reduce Motion; older versions keep their own look.
final class SystemBarFactory: NSObject, FlutterPlatformViewFactory {
  private let messenger: FlutterBinaryMessenger
  init(_ messenger: FlutterBinaryMessenger) { self.messenger = messenger }
  func createArgsCodec() -> FlutterMessageCodec & NSObjectProtocol { FlutterStandardMessageCodec.sharedInstance() }
  func create(withFrame frame: CGRect, viewIdentifier id: Int64, arguments args: Any?) -> FlutterPlatformView {
    SystemBar(frame, FlutterMethodChannel(name: "navikont/bar_\(id)", binaryMessenger: messenger), args as? [String: Any] ?? [:])
  }
}

final class SystemBar: NSObject, FlutterPlatformView, UITabBarDelegate {
  private let host: UIView
  private let channel: FlutterMethodChannel
  private var tabBar: UITabBar?
  private var navigationBar: UINavigationBar?

  init(_ frame: CGRect, _ channel: FlutterMethodChannel, _ args: [String: Any]) {
    host = UIView(frame: frame)
    self.channel = channel
    super.init()
    host.backgroundColor = .clear
    host.overrideUserInterfaceStyle = .light
    if let tint = args["tint"] as? Int { host.tintColor = UIColor(argb: tint) }
    if args["tabs"] != nil { addTabBar() } else { addNavigationBar() }
    apply(args)
    channel.setMethodCallHandler { [weak self] call, result in
      if call.method == "update", let a = call.arguments as? [String: Any] { self?.apply(a) }
      result(nil)
    }
  }

  func view() -> UIView { host }

  private func addTabBar() {
    let bar = UITabBar()
    bar.delegate = self
    pin(bar, top: host.topAnchor)
    tabBar = bar
  }

  private func addNavigationBar() {
    let bar = UINavigationBar()
    let look = UINavigationBarAppearance()
    look.configureWithTransparentBackground()
    bar.standardAppearance = look
    bar.scrollEdgeAppearance = look
    bar.items = [UINavigationItem()]
    pin(bar, top: nil)
    navigationBar = bar
  }

  private func pin(_ bar: UIView, top: NSLayoutYAxisAnchor?) {
    bar.translatesAutoresizingMaskIntoConstraints = false
    host.addSubview(bar)
    NSLayoutConstraint.activate([
      bar.leadingAnchor.constraint(equalTo: host.leadingAnchor),
      bar.trailingAnchor.constraint(equalTo: host.trailingAnchor),
      bar.bottomAnchor.constraint(equalTo: host.bottomAnchor),
    ])
    top.map { bar.topAnchor.constraint(equalTo: $0).isActive = true }
  }

  private func apply(_ a: [String: Any]) {
    if let bar = tabBar, let tabs = a["tabs"] as? [[String: Any]] {
      if bar.items?.count != tabs.count {
        bar.items = tabs.enumerated().map { i, t in
          let name = t["symbol"] as? String ?? ""
          return UITabBarItem(title: t["label"] as? String, image: UIImage(systemName: name), tag: i)
        }
      }
      bar.selectedItem = bar.items?[a["selected"] as? Int ?? 0]
    }
    if let item = navigationBar?.topItem {
      let actions = (a["actions"] as? [[String: Any]] ?? []).enumerated().map { i, x in button(x, i) }
      item.rightBarButtonItems = actions.reversed()
      item.leftBarButtonItem = (a["back"] as? String).map { button(["label": $0, "symbol": "chevron.backward"], -1) }
      let title = UILabel()
      title.text = a["title"] as? String
      title.font = .systemFont(ofSize: 17, weight: .semibold)
      title.textAlignment = .center
      title.numberOfLines = 2
      title.adjustsFontSizeToFitWidth = true
      title.minimumScaleFactor = 0.8
      title.accessibilityTraits = .header
      if a["branded"] as? Bool == true, let image = UIImage(named: "LaunchImage") {
        let logo = UIImageView(image: image)
        logo.isAccessibilityElement = false
        logo.widthAnchor.constraint(equalToConstant: 28).isActive = true
        logo.heightAnchor.constraint(equalToConstant: 28).isActive = true
        let heading = UIStackView(arrangedSubviews: [logo, title])
        heading.alignment = .center
        heading.spacing = 8
        if !actions.isEmpty && item.leftBarButtonItem == nil {
          // The centered title slot reserves the action width on both sides.
          title.numberOfLines = 1
          title.textAlignment = .natural
          heading.isUserInteractionEnabled = false
          let brand = UIBarButtonItem(customView: heading)
          if #available(iOS 26.0, *) { brand.hidesSharedBackground = true }
          item.titleView = nil
          item.leftBarButtonItem = brand
        } else {
          item.titleView = heading
        }
      } else {
        item.titleView = title
      }
    }
  }

  /// Back is reported as -1, the other buttons by their position.
  private func button(_ x: [String: Any], _ index: Int) -> UIBarButtonItem {
    let action = UIAction { [weak self] _ in self?.channel.invokeMethod("tap", arguments: index) }
    let b = UIBarButtonItem(title: nil, image: UIImage(systemName: x["symbol"] as? String ?? ""), primaryAction: nil, menu: nil)
    b.primaryAction = action
    b.image = UIImage(systemName: x["symbol"] as? String ?? "")
    b.accessibilityLabel = x["label"] as? String
    return b
  }

  func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) { channel.invokeMethod("tap", arguments: item.tag) }
}

// MARK: - System alert

final class SystemAlert {
  static let shared = SystemAlert()
  private var channel: FlutterMethodChannel?
  private weak var open: UIAlertController?
  private var pending: FlutterResult?

  func attach(_ messenger: FlutterBinaryMessenger) {
    channel = FlutterMethodChannel(name: "navikont/alert", binaryMessenger: messenger)
    channel?.setMethodCallHandler { [weak self] call, result in
      switch call.method {
      case "show": self?.show(call.arguments as? [String: Any] ?? [:], result)
      case "dismiss": self?.close(); result(nil)
      default: result(FlutterMethodNotImplemented)
      }
    }
  }

  private func show(_ a: [String: Any], _ result: @escaping FlutterResult) {
    close()
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    guard var top = scenes.flatMap(\.windows).first(where: \.isKeyWindow)?.rootViewController else { return result(nil) }
    while let next = top.presentedViewController { top = next }
    let alert = UIAlertController(title: a["title"] as? String, message: a["message"] as? String, preferredStyle: .alert)
    alert.overrideUserInterfaceStyle = .light
    if let tint = a["tint"] as? Int { alert.view.tintColor = UIColor(argb: tint) }
    for x in a["actions"] as? [[String: Any]] ?? [] {
      let kind = x["kind"] as? String
      let style: UIAlertAction.Style = kind == "cancel" ? .cancel : kind == "destructive" ? .destructive : .default
      let action = UIAlertAction(title: x["label"] as? String, style: style) { [weak self] _ in self?.finish(x["id"] as? String) }
      alert.addAction(action)
      if kind == "primary" { alert.preferredAction = action }
    }
    open = alert
    pending = result
    top.present(alert, animated: true)
  }

  private func close() {
    open?.dismiss(animated: false)
    finish(nil)
  }

  private func finish(_ id: String?) {
    pending?(id)
    pending = nil
    open = nil
  }
}

extension UIColor {
  convenience init(argb v: Int) {
    self.init(red: CGFloat(v >> 16 & 0xFF) / 255, green: CGFloat(v >> 8 & 0xFF) / 255, blue: CGFloat(v & 0xFF) / 255, alpha: CGFloat(v >> 24 & 0xFF) / 255)
  }
}
