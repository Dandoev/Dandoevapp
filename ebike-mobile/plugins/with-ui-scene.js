// Expo config plugin: start the iPhone app through a UIScene (UIWindowSceneDelegate).
//
// Apps built with the iOS 27 SDK (Xcode 27) that still use the old window-only app
// lifecycle are killed by iOS at launch (_UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption).
// Expo SDK 55 / React Native 0.83 don't adopt scenes yet, so this plugin:
//   1. declares a single-window scene in Info.plist (UIApplicationSceneManifest);
//   2. stops AppDelegate from creating the window, and keeps the launch options;
//   3. adds a SceneDelegate that creates the window and starts React Native in it,
//      passing on links that open the app (password reset, e-mail confirmation).
// Remove it once Expo's own template uses a SceneDelegate.
const { withAppDelegate, withInfoPlist } = require('@expo/config-plugins');

const SCENE_DELEGATE = `
// Added by plugins/with-ui-scene.js
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene,
          let appDelegate = UIApplication.shared.delegate as? AppDelegate,
          let factory = appDelegate.reactNativeFactory else { return }

    // A link that opened the app: hand it to React Native as a launch option, so
    // Linking.getInitialURL() returns it like it did before scenes.
    var launchOptions = appDelegate.launchOptions ?? [:]
    if let url = connectionOptions.urlContexts.first?.url {
      launchOptions[.url] = url
    }
    if let activity = connectionOptions.userActivities.first {
      let activityInfo: [String: Any] = [
        UIApplication.LaunchOptionsKey.userActivityType.rawValue: activity.activityType,
        "UIApplicationLaunchOptionsUserActivityKey": activity,
      ]
      launchOptions[.userActivityDictionary] = activityInfo
    }

    let window = UIWindow(windowScene: windowScene)
    self.window = window
    appDelegate.window = window
    factory.startReactNative(withModuleName: "main", in: window, launchOptions: launchOptions)
  }

  // Links while the app is already running.
  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    for context in URLContexts {
      _ = RCTLinkingManager.application(UIApplication.shared, open: context.url, options: [:])
    }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    _ = RCTLinkingManager.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
  }
}
`;

const WINDOW_SETUP = /#if os\(iOS\) \|\| os\(tvOS\)\s*\n\s*window = UIWindow\(frame: UIScreen\.main\.bounds\)\s*\n\s*factory\.startReactNative\(\s*withModuleName: "main",\s*in: window,\s*launchOptions: launchOptions\)\s*\n\s*#endif/;

function patchAppDelegate(src) {
  if (src.includes('class SceneDelegate')) return src; // already patched
  if (!WINDOW_SETUP.test(src)) {
    throw new Error('with-ui-scene: AppDelegate.swift no longer matches the Expo 55 template. Update plugins/with-ui-scene.js.');
  }
  return src
    .replace(
      'var reactNativeFactory: RCTReactNativeFactory?',
      'var reactNativeFactory: RCTReactNativeFactory?\n  var launchOptions: [UIApplication.LaunchOptionsKey: Any]?'
    )
    .replace(
      WINDOW_SETUP,
      '    // The window is created by SceneDelegate (UIScene lifecycle, required by the iOS 27 SDK).\n    self.launchOptions = launchOptions'
    )
    .concat(SCENE_DELEGATE);
}

module.exports = function withUIScene(config) {
  config = withInfoPlist(config, (cfg) => {
    cfg.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: 'Default Configuration',
            UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
          },
        ],
      },
    };
    return cfg;
  });

  return withAppDelegate(config, (cfg) => {
    if (cfg.modResults.language !== 'swift') {
      throw new Error('with-ui-scene: expected a Swift AppDelegate.');
    }
    cfg.modResults.contents = patchAppDelegate(cfg.modResults.contents);
    return cfg;
  });
};

module.exports.patchAppDelegate = patchAppDelegate;
