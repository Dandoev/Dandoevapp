import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { api } from '../lib/api';
import { useTheme } from '../theme';
import { Sheet } from './inputs';
import { STROKE, T } from './ui';

type Bank = { id: string; name: string; note?: string };
/** What to send with the set-up request; null when the rider closed the list. */
type Choice = { bank?: string } | null;

/**
 * Asks "Which bank do you want to use?" before a direct debit is set up: the bank decides which
 * payment company's page opens. `chooseBank` answers at once when there is nothing to ask.
 * Render `bankSheet` in the same screen.
 */
export function useBankChoice() {
  const c = useTheme();
  const [banks, setBanks] = useState<Bank[]>([]);
  const [open, setOpen] = useState(false);
  const waiting = useRef<((choice: Choice) => void) | null>(null);

  const answer = (choice: Choice) => {
    const done = waiting.current;
    waiting.current = null;
    setOpen(false);
    // iOS can't open the bank page while the sheet is still sliding away.
    if (done) setTimeout(() => done(choice), 500);
  };
  // Leaving the screen counts as closing the list.
  useEffect(() => () => { waiting.current?.(null); waiting.current = null; }, []);

  const chooseBank = async (): Promise<Choice> => {
    const r = await api<{ data: { bankOptions?: Bank[] | null } }>('/api/payments/mandate');
    const options = r.data?.bankOptions;
    if (!options?.length) return {};
    setBanks(options);
    setOpen(true);
    return new Promise<Choice>(resolve => { waiting.current = resolve; });
  };

  const bankSheet = (
    <Sheet visible={open} onClose={() => answer(null)}>
      <T v="headline">Which bank do you want to use?</T>
      <T v="caption" color={c.ink2} style={{ marginTop: 6 }}>
        Bank not on the list? It doesn&apos;t work with automatic payments yet. Choose another of your banks, or pay from your wallet or with a card.
      </T>
      <ScrollView style={{ maxHeight: 380, marginTop: 10 }}>
        {banks.map(b => (
          <Pressable key={b.id} onPress={() => answer({ bank: b.id })} accessibilityRole="button" accessibilityLabel={b.note ? `${b.name}, ${b.note}` : b.name}
            style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', minHeight: 50, paddingVertical: 10, borderRadius: 10 }, pressed && { backgroundColor: c.line2 }]}>
            <View style={{ flex: 1 }}>
              <T>{b.name}</T>
              {b.note ? <T v="caption" color={c.ink2}>{b.note}</T> : null}
            </View>
            <ChevronRight size={18} color={c.ink3} strokeWidth={STROKE} />
          </Pressable>
        ))}
      </ScrollView>
    </Sheet>
  );

  return { chooseBank, bankSheet };
}
