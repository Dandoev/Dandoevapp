import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';

import '../config/env.dart';
import '../network/api_client.dart';

/// How riders reach DandoEv support. Set by staff in Admin → Loan Settings →
/// Support contact (the same contact the customer app shows), served publicly
/// at GET /api/support-contact so it works before sign-in.
class SupportContact {
  const SupportContact({this.phone = '', this.whatsapp = '', this.email = '', this.hours = ''});

  factory SupportContact.fromJson(Map<String, dynamic> j) => SupportContact(
        phone: (j['phone'] as String?)?.trim() ?? '',
        whatsapp: (j['whatsapp'] as String?)?.trim() ?? '',
        email: (j['email'] as String?)?.trim() ?? '',
        hours: (j['hours'] as String?)?.trim() ?? '',
      );

  final String phone, whatsapp, email, hours;

  Map<String, dynamic> toJson() => {'phone': phone, 'whatsapp': whatsapp, 'email': email, 'hours': hours};

  bool get hasPhone => phone.isNotEmpty;
}

/// The last contact the admin set. Shows the copy saved on the phone straight
/// away (so it works offline), then refreshes it from the backend.
class SupportContactController extends Notifier<SupportContact> {
  static const _cacheKey = 'support_contact';

  @override
  SupportContact build() {
    _load();
    // Until anything loads: a number baked in at build time, if one was given.
    return const SupportContact(phone: Env.supportPhone);
  }

  Future<void> _load() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final cached = prefs.getString(_cacheKey);
      if (cached != null) state = SupportContact.fromJson(jsonDecode(cached) as Map<String, dynamic>);

      final res = await ref.read(apiClientProvider).get('/api/support-contact');
      final data = res['data'];
      if (data is! Map<String, dynamic>) return;
      final fresh = SupportContact.fromJson(data);
      // Keep the build-time number if the admin hasn't set one yet.
      state = fresh.hasPhone ? fresh : SupportContact(phone: Env.supportPhone, whatsapp: fresh.whatsapp, email: fresh.email, hours: fresh.hours);
      await prefs.setString(_cacheKey, jsonEncode(fresh.toJson()));
    } catch (_) {
      // Offline or the backend is down: keep what we have.
    }
  }

  /// Opens the phone's dialler with the support number.
  Future<void> call() async {
    final digits = state.phone.replaceAll(RegExp(r'[^0-9+]'), '');
    if (digits.isEmpty) return;
    await launchUrl(Uri(scheme: 'tel', path: digits));
  }
}

/// Calls support, or says why it can't: a call button must never do nothing.
void callSupport(BuildContext context, WidgetRef ref) {
  if (ref.read(supportContactProvider).hasPhone) {
    ref.read(supportContactProvider.notifier).call();
    return;
  }
  ScaffoldMessenger.of(context).showSnackBar(
    const SnackBar(content: Text("We couldn't load the support number. Check your connection and try again.")),
  );
  ref.invalidate(supportContactProvider);
}

final supportContactProvider = NotifierProvider<SupportContactController, SupportContact>(SupportContactController.new);
