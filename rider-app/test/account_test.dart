import 'package:dandoev_rider/core/network/api_client.dart';
import 'package:dandoev_rider/core/storage/session_store.dart';
import 'package:dandoev_rider/core/support/support_contact.dart';
import 'package:dandoev_rider/features/profile/data/account_api.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _Session extends SessionStore {
  @override
  Future<String?> token() async => 'sample-token';
  @override
  Future<void> save(String token) async {}
  @override
  Future<void> clear() async {}
}

ProviderContainer _container() {
  SharedPreferences.setMockInitialValues({});
  return ProviderContainer(overrides: [
    sessionStoreProvider.overrideWithValue(_Session()),
    apiClientProvider.overrideWith((ref) => ApiClient(ref.watch(sessionStoreProvider), mock: true)),
  ]);
}

void main() {
  test('delete account: request → under review → cancelled (same queue as the DandoEv app)', () async {
    final c = _container();
    addTearDown(c.dispose);
    final api = c.read(accountApiProvider);

    final before = await api.deletionStatus();
    expect(before.request, isNull);
    expect(before.blockers, contains('OPEN_LOAN')); // a running bike plan blocks approval, not the request

    expect(await api.requestDeletion("I don't need a bike any more"), contains('7 days'));
    final pending = await api.deletionStatus();
    expect(pending.request?.pending, isTrue);

    expect(await api.cancelDeletion(), contains('cancelled'));
    expect((await api.deletionStatus()).request, isNull);
  });

  test('support number comes from the admin setting, and is kept for offline use', () async {
    final c = _container();
    addTearDown(c.dispose);
    final sub = c.listen(supportContactProvider, (_, _) {});
    addTearDown(sub.close);
    await Future<void>.delayed(const Duration(milliseconds: 700)); // the sample backend's delay
    expect(c.read(supportContactProvider).phone, '+234 800 326 3638');
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getString('support_contact'), contains('326 3638'));
  });
}
