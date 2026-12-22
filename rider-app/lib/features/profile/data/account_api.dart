import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';

/// A request to delete the rider's DandoEv account. Staff review it in
/// Admin → Account Deletions (the same queue as the DandoEv app) and approve it
/// only once nothing is owed.
class DeletionRequest {
  DeletionRequest({required this.status, required this.requestedAt, this.rejectionReason});

  factory DeletionRequest.fromJson(Map<String, dynamic> j) => DeletionRequest(
        status: j['status'] as String,
        requestedAt: DateTime.parse(j['requestedAt'] as String),
        rejectionReason: j['rejectionReason'] as String?,
      );

  final String status; // pending | completed | rejected | cancelled
  final DateTime requestedAt;
  final String? rejectionReason;

  bool get pending => status == 'pending';
}

class DeletionStatus {
  DeletionStatus({this.request, required this.reviewDays, required this.blockers});

  factory DeletionStatus.fromJson(Map<String, dynamic> j) => DeletionStatus(
        request: j['request'] == null ? null : DeletionRequest.fromJson(j['request'] as Map<String, dynamic>),
        reviewDays: (j['reviewDays'] as num?)?.toInt() ?? 7,
        blockers: ((j['blockers'] as List?) ?? const []).cast<String>(),
      );

  final DeletionRequest? request;
  final int reviewDays;
  /// OPEN_LOAN | OUTSTANDING_BALANCE | DEFAULTED | RECOVERY_CASE | WALLET_BALANCE
  final List<String> blockers;
}

class AccountApi {
  AccountApi(this._api);
  final ApiClient _api;
  static const _path = '/api/rider/account/deletion-request';

  Future<DeletionStatus> deletionStatus() async => DeletionStatus.fromJson(await _api.get(_path));

  /// Returns the message to show ("…review it within 7 days").
  Future<String> requestDeletion(String? reason) async => (await _api.post(_path, {'reason': reason}))['message'] as String? ?? 'Request sent.';

  Future<String> cancelDeletion() async => (await _api.delete(_path))['message'] as String? ?? 'Request cancelled.';
}

final accountApiProvider = Provider<AccountApi>((ref) => AccountApi(ref.watch(apiClientProvider)));

final deletionStatusProvider = FutureProvider.autoDispose<DeletionStatus>((ref) => ref.watch(accountApiProvider).deletionStatus());
