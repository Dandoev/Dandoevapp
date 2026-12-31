import 'dart:math';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../config/env.dart';
import '../storage/session_store.dart';
import 'mock_backend.dart';

/// A failed request, with a message that can be shown to the rider as it is.
class ApiException implements Exception {
  ApiException(this.message, {this.status, this.code});
  final String message;
  final int? status;
  final String? code; // machine-readable, e.g. "unknown_chassis", "wrong_code"

  bool get isOffline => status == null;
  bool get isUnauthorised => status == 401;

  @override
  String toString() => message;
}

/// Talks to the DandoEv backend (/api/rider/*). Adds the session token, and an
/// Idempotency-Key on writes so a retried swap or report is never done twice.
class ApiClient {
  ApiClient(this._session, {this.onUnauthorised, this.onLockedOut, bool? mock})
      : dio = Dio(BaseOptions(
          baseUrl: Env.apiBaseUrl,
          connectTimeout: const Duration(seconds: 10),
          receiveTimeout: const Duration(seconds: 20),
          headers: {'Accept': 'application/json'},
        )) {
    dio.interceptors.add(InterceptorsWrapper(onRequest: (o, h) async {
      final token = await _session.token();
      if (token != null) o.headers['Authorization'] = 'Bearer $token';
      h.next(o);
    }));
    if (mock ?? Env.useMock) dio.interceptors.add(MockBackend());
  }

  final Dio dio;
  final SessionStore _session;
  /// Called on a 401, e.g. the bike was reassigned: main() signs the rider out.
  final void Function()? onUnauthorised;
  /// Called with the reason when too many plan payments are missed: main() shows the locked screen.
  final void Function(String why)? onLockedOut;

  static String newIdempotencyKey() {
    final r = Random.secure();
    return List.generate(16, (_) => r.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
  }

  Future<Map<String, dynamic>> get(String path, {Map<String, dynamic>? query}) =>
      _send(() => dio.get<Map<String, dynamic>>(path, queryParameters: query));

  Future<Map<String, dynamic>> post(String path, Object? body, {String? idempotencyKey}) => _send(() => dio.post<Map<String, dynamic>>(
        path,
        data: body,
        options: Options(headers: {'Idempotency-Key': idempotencyKey ?? newIdempotencyKey()}),
      ));

  /// A picture, or null when there isn't one or it can't be fetched: the screen does without it.
  Future<Uint8List?> picture(String path, {Map<String, dynamic>? query}) async {
    try {
      final r = await dio.get<List<int>>(path, queryParameters: query, options: Options(responseType: ResponseType.bytes));
      final b = r.data;
      return b == null || b.isEmpty ? null : Uint8List.fromList(b);
    } on DioException {
      return null;
    }
  }

  /// Sends one file as a form. [open] is read again on every try. No name is sent: it can say things about the rider.
  Future<Map<String, dynamic>> upload(String path, Stream<List<int>> Function() open, int length, {void Function(double done)? onProgress}) => _send(() => dio.post<Map<String, dynamic>>(
        path,
        data: FormData.fromMap({'file': MultipartFile.fromStream(open, length, filename: 'file')}),
        options: Options(sendTimeout: const Duration(minutes: 10), receiveTimeout: const Duration(minutes: 2)), // a video on a slow network
        onSendProgress: (sent, total) => onProgress?.call(total <= 0 ? 0 : sent / total),
      ));

  Future<Map<String, dynamic>> delete(String path) => _send(() => dio.delete<Map<String, dynamic>>(path));

  Future<Map<String, dynamic>> _send(Future<Response<Map<String, dynamic>>> Function() call) async {
    try {
      final res = await call();
      return res.data ?? const {};
    } on DioException catch (e) {
      final status = e.response?.statusCode;
      final data = e.response?.data;
      final body = data is Map ? data : const {};
      if (status == 401) onUnauthorised?.call();
      if (status == null) {
        throw ApiException("You're offline. Check your connection and try again.");
      }
      if (status == 403 && body['code'] == 'payments_locked') onLockedOut?.call('${body['error']}');
      throw ApiException(
        (body['error'] as String?) ?? 'Something went wrong. Please try again.',
        status: status,
        code: body['code'] as String?,
      );
    }
  }
}

/// Set up in main() so a 401 can sign the rider out.
final apiClientProvider = Provider<ApiClient>((ref) => ApiClient(ref.watch(sessionStoreProvider)));
