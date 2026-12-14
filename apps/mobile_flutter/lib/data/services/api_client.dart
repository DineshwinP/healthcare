import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:uuid/uuid.dart';
import '../../domain/models/core_models.dart';
import '../../domain/models/pilot_constants.dart';

enum ApiTarget { core, emergency }

class ApiFieldError {
  final String field;
  final String ruleId;
  final String message;

  const ApiFieldError({
    required this.field,
    required this.ruleId,
    required this.message,
  });

  factory ApiFieldError.fromJson(Map<String, dynamic> json) => ApiFieldError(
        field: json['field']?.toString() ?? 'body',
        ruleId: json['rule_id']?.toString() ?? 'VALIDATION_ERROR',
        message: json['message']?.toString() ?? 'Invalid value',
      );
}

class ApiException implements Exception {
  final int status;
  final String code;
  final String message;
  final bool retryable;
  final String correlationId;
  final int? currentVersion;
  final List<ApiFieldError> fieldErrors;

  const ApiException({
    required this.status,
    required this.code,
    required this.message,
    required this.retryable,
    required this.correlationId,
    this.currentVersion,
    this.fieldErrors = const <ApiFieldError>[],
  });

  @override
  String toString() => '[$code] $message (HTTP $status · corr: $correlationId)';
}

String defaultHostForPlatform() {
  if (kIsWeb) return 'localhost';
  return defaultTargetPlatform == TargetPlatform.android ? '10.0.2.2' : 'localhost';
}

String defaultCoreApiUrl() {
  const envUrl = String.fromEnvironment('CORE_API_URL');
  if (envUrl.isNotEmpty) return envUrl;
  return 'http://${defaultHostForPlatform()}:4000';
}

String defaultEmergencyApiUrl() {
  const envUrl = String.fromEnvironment('EMERGENCY_API_URL');
  if (envUrl.isNotEmpty) return envUrl;
  return 'http://${defaultHostForPlatform()}:4100';
}

class ApiClient {
  ApiClient({
    String? coreBaseUrl,
    String? emergencyBaseUrl,
    http.Client Function()? clientFactory,
  })  : _coreBaseUrl = coreBaseUrl ?? defaultCoreApiUrl(),
        _emergencyBaseUrl = emergencyBaseUrl ?? defaultEmergencyApiUrl(),
        _clientFactory = clientFactory ?? http.Client.new;

  final Uuid _uuid = const Uuid();
  final http.Client Function() _clientFactory;
  final Set<http.Client> _memberScopedClients = <http.Client>{};

  String _coreBaseUrl;
  String _emergencyBaseUrl;

  String get coreBaseUrl => _coreBaseUrl;
  String get emergencyBaseUrl => _emergencyBaseUrl;

  void configureUrls({required String coreUrl, required String emergencyUrl}) {
    _coreBaseUrl = coreUrl.trim().replaceAll(RegExp(r'/+$'), '');
    _emergencyBaseUrl = emergencyUrl.trim().replaceAll(RegExp(r'/+$'), '');
  }

  /// INV-08: Abort all in-flight member-scoped confirmations when switching members.
  void abortInFlightMemberRequests() {
    for (final client in List<http.Client>.from(_memberScopedClients)) {
      client.close();
    }
    _memberScopedClients.clear();
  }

  Future<Map<String, dynamic>> requestJson(
    ApiTarget target,
    String path, {
    String method = 'GET',
    Map<String, dynamic>? body,
    String? token,
    String? caseReceipt,
    String? ifMatch,
    String? idempotencyKey,
    String? correlationId,
    String tenantId = PilotIds.tenantId,
    bool memberScoped = false,
  }) async {
    final baseUrl = target == ApiTarget.core ? _coreBaseUrl : _emergencyBaseUrl;
    final corrId = correlationId ?? _uuid.v4();
    final idemKey = idempotencyKey ?? _uuid.v4();
    final upperMethod = method.toUpperCase();

    final headers = <String, String>{
      'X-Correlation-Id': corrId,
      'X-Tenant-Id': tenantId,
      'Accept': 'application/json',
    };
    if (upperMethod != 'GET') {
      headers['Idempotency-Key'] = idemKey;
    }
    if (body != null) {
      headers['Content-Type'] = 'application/json';
    }
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }
    if (caseReceipt != null && caseReceipt.isNotEmpty) {
      headers['X-Case-Receipt'] = caseReceipt;
    }
    if (ifMatch != null && ifMatch.isNotEmpty) {
      headers['If-Match'] = ifMatch;
    }

    final client = _clientFactory();
    if (memberScoped) {
      _memberScopedClients.add(client);
    }

    try {
      final uri = Uri.parse('$baseUrl$path');
      final encodedBody = body != null ? jsonEncode(body) : null;
      late final http.Response response;
      const timeout = Duration(seconds: 25);

      switch (upperMethod) {
        case 'GET':
          response = await client.get(uri, headers: headers).timeout(timeout);
        case 'POST':
          response = await client.post(uri, headers: headers, body: encodedBody).timeout(timeout);
        case 'PATCH':
          response = await client.patch(uri, headers: headers, body: encodedBody).timeout(timeout);
        case 'PUT':
          response = await client.put(uri, headers: headers, body: encodedBody).timeout(timeout);
        case 'DELETE':
          response = await client.delete(uri, headers: headers, body: encodedBody).timeout(timeout);
        default:
          throw ApiException(
            status: 400,
            code: 'UNSUPPORTED_METHOD',
            message: 'Unsupported HTTP method $upperMethod',
            retryable: false,
            correlationId: corrId,
          );
      }

      Map<String, dynamic> decoded = <String, dynamic>{};
      if (response.body.trim().isNotEmpty) {
        final raw = jsonDecode(response.body);
        decoded = asJsonMap(raw);
      }

      if (response.statusCode < 200 || response.statusCode >= 300) {
        final fieldErrs = asJsonMapList(decoded['field_errors']).map(ApiFieldError.fromJson).toList();
        throw ApiException(
          status: response.statusCode,
          code: decoded['code']?.toString() ?? 'HTTP_${response.statusCode}',
          message: decoded['message']?.toString() ?? 'Request failed (${response.statusCode})',
          retryable: decoded['retryable'] == true || response.statusCode >= 500,
          correlationId: decoded['correlation_id']?.toString() ?? corrId,
          currentVersion: decoded['current_version'] is num
              ? (decoded['current_version'] as num).toInt()
              : null,
          fieldErrors: fieldErrs,
        );
      }

      return decoded;
    } on ApiException {
      rethrow;
    } on TimeoutException {
      throw ApiException(
        status: 504,
        code: 'TIMEOUT',
        message: 'Service timed out ($baseUrl)',
        retryable: true,
        correlationId: corrId,
      );
    } on Object catch (err) {
      throw ApiException(
        status: 0,
        code: 'NETWORK_UNAVAILABLE',
        message: err.toString(),
        retryable: true,
        correlationId: corrId,
      );
    } finally {
      _memberScopedClients.remove(client);
      client.close();
    }
  }
}
