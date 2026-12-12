import 'package:go_router/go_router.dart';
import '../../features/auth/login_screen.dart';
import '../../features/consumer_health/health_hub_screen.dart';
import '../../features/emergency_sos/sos_screen.dart';
import '../../features/field_gov/field_gov_hub_screen.dart';
import '../../features/home/home_screen.dart';
import '../../features/ops/ops_hub_screen.dart';
import '../state/app_controller.dart';
import '../widgets/app_shell_scaffold.dart';

GoRouter createAarogyaRouter(AppController controller) {
  return GoRouter(
    initialLocation: '/',
    routes: <RouteBase>[
      StatefulShellRoute.indexedStack(
        builder: (context, state, navigationShell) {
          return AppShellScaffold(
            controller: controller,
            navigationShell: navigationShell,
          );
        },
        branches: <StatefulShellBranch>[
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/',
                builder: (context, state) => HomeScreen(controller: controller),
              ),
              GoRoute(
                path: '/login',
                builder: (context, state) => LoginScreen(controller: controller),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/sos',
                builder: (context, state) => SosScreen(controller: controller),
              ),
              GoRoute(
                path: '/sos/card/:token',
                builder: (context, state) => SosScreen(
                  controller: controller,
                  initialPublicCardToken: state.pathParameters['token'],
                ),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/health',
                builder: (context, state) => HealthHubScreen(
                  controller: controller,
                  initialTab: state.uri.queryParameters['tab'] ?? 'twin',
                ),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/ops',
                builder: (context, state) => OpsHubScreen(
                  controller: controller,
                  initialTab: state.uri.queryParameters['tab'] ?? 'clinician',
                ),
              ),
              GoRoute(
                path: '/hospital',
                redirect: (context, state) => '/ops?tab=hospital',
              ),
              GoRoute(
                path: '/pharmacy-ops',
                redirect: (context, state) => '/ops?tab=pharmacy',
              ),
              GoRoute(
                path: '/diagnostics-ops',
                redirect: (context, state) => '/ops?tab=diagnostics',
              ),
              GoRoute(
                path: '/payer',
                redirect: (context, state) => '/ops?tab=payer',
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/field-gov',
                builder: (context, state) => FieldGovHubScreen(
                  controller: controller,
                  initialTab: state.uri.queryParameters['tab'] ?? 'field',
                ),
              ),
              GoRoute(
                path: '/governance',
                redirect: (context, state) => '/field-gov?tab=governance',
              ),
            ],
          ),
        ],
      ),
    ],
  );
}
