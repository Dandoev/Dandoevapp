import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/network/api_client.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../data/service_models.dart';

class BookServiceScreen extends ConsumerStatefulWidget {
  const BookServiceScreen({super.key});
  @override
  ConsumerState<BookServiceScreen> createState() => _BookServiceScreenState();
}

class _BookServiceScreenState extends ConsumerState<BookServiceScreen> {
  String _type = 'routine';
  DateTime _day = DateTime.now().add(const Duration(days: 1));
  final _note = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _pickDay() async {
    final now = DateTime.now();
    final d = await showDatePicker(context: context, initialDate: _day, firstDate: now, lastDate: now.add(const Duration(days: 58)));
    if (d != null) setState(() => _day = d);
  }

  Future<void> _send() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(apiClientProvider).post('/api/rider/service/book', {'type': _type, 'preferredOn': DateFormat('yyyy-MM-dd').format(_day), 'note': _note.text.trim()});
      if (!mounted) return;
      ref.invalidate(serviceProvider);
      messenger.showSnackBar(const SnackBar(content: Text('Request sent. We’ll confirm a time.')));
      context.pop();
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Scaffold(
      appBar: AppBar(title: const Text('Book a service')),
      body: ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 32), children: [
        Text('What does it need?', style: AppText.heading),
        const SizedBox(height: 10),
        Wrap(spacing: 8, runSpacing: 4, children: [
          for (final t in serviceTypes.entries)
            ChoiceChip(
              label: Text(t.value),
              selected: _type == t.key,
              showCheckmark: false,
              onSelected: (_) => setState(() => _type = t.key),
              selectedColor: c.ink,
              backgroundColor: c.surface,
              side: BorderSide(color: _type == t.key ? c.ink : c.line),
              labelStyle: AppText.caption.copyWith(fontSize: 14, fontWeight: FontWeight.w600, color: _type == t.key ? c.paper : c.ink),
              shape: const StadiumBorder(),
            ),
        ]),
        const SizedBox(height: 24),
        Text('Which day suits you?', style: AppText.heading),
        const SizedBox(height: 10),
        InfoCard(padding: EdgeInsets.zero, child: IconRow(icon: Icons.calendar_today_rounded, title: DateFormat('EEEE d MMMM').format(_day), subtitle: 'Tap to change', onTap: _pickDay)),
        const SizedBox(height: 24),
        Text('Anything we should know?', style: AppText.heading),
        const SizedBox(height: 10),
        TextField(controller: _note, maxLines: 3, maxLength: 300, decoration: const InputDecoration(hintText: 'e.g. The front brake squeaks')),
        if (_error != null) ...[const SizedBox(height: 8), Text(_error!, style: AppText.caption.copyWith(fontSize: 14, color: c.crit))],
        const SizedBox(height: 12),
        AppButton('Send request', loading: _busy, onPressed: _send),
        const SizedBox(height: 10),
        Text('DandoEv confirms the time and place. You get an alert when it’s set.', textAlign: TextAlign.center, style: AppText.caption.copyWith(color: c.caption)),
      ]),
    );
  }
}
