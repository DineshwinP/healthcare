import 'package:material_ui/material_ui.dart';
import 'package:go_router/go_router.dart';
import 'l10n/app_localizations.dart';
import 'ui/core/navigation/aarogya_router.dart';
import 'ui/core/state/app_controller.dart';
import 'ui/core/theme/aarogya_theme.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const AarogyaTwinApp());
}

class AarogyaTwinApp extends StatefulWidget {
  const AarogyaTwinApp({super.key, this.controller});

  final AppController? controller;

  @override
  State<AarogyaTwinApp> createState() => _AarogyaTwinAppState();
}

class _AarogyaTwinAppState extends State<AarogyaTwinApp> {
  late final AppController _controller;
  late final GoRouter _router;

  @override
  void initState() {
    super.initState();
    _controller = widget.controller ?? AppController();
    _router = createAarogyaRouter(_controller);
    if (!_controller.initialized) {
      _controller.initialize();
    }
  }

  @override
  void dispose() {
    if (widget.controller == null) {
      _controller.dispose();
    }
    _router.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _controller,
      builder: (context, _) {
        final lightTheme = AarogyaTheme.build(
          highContrast: _controller.highContrast,
          seniorMode: _controller.seniorMode,
        );
        return MaterialApp.router(
          title: 'AarogyaTwin v1',
          debugShowCheckedModeBanner: false,
          locale: _controller.locale,
          localizationsDelegates: const <LocalizationsDelegate<dynamic>>[
            AppLocalizations.delegate,
            ...GlobalMaterialLocalizations.delegates,
          ],
          supportedLocales: AppLocalizations.supportedLocales,
          theme: lightTheme,
          darkTheme: lightTheme,
          themeMode: ThemeMode.light,
          routerConfig: _router,
        );
      },
    );
  }
}
