import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Image } from 'react-native';
import { ArrowLeft, Minus, Plus, Trash2, ShoppingBag } from 'lucide-react-native';
import { MobileCartItem, readCart, removeFromCart, setCartQuantity } from '../lib/cart';
import { getProductAsset } from '../lib/bike-assets';

export default function CartScreen({ onBack, onCheckout }: { onBack: () => void; onCheckout: (items: MobileCartItem[]) => void }) {
  const [items, setItems] = useState<MobileCartItem[]>([]);
  const refresh = useCallback(() => { readCart().then(setItems); }, []);
  useEffect(() => { refresh(); }, [refresh]);
  const total = items.reduce((sum, item) => sum + Number(item.product.price) * item.quantity, 0);
  return <View style={styles.container}>
    <View style={styles.header}><TouchableOpacity onPress={onBack} accessibilityLabel="Back"><ArrowLeft color="#0A154F" /></TouchableOpacity><Text style={styles.title}>Your cart</Text><View style={{ width: 24 }} /></View>
    {!items.length ? <View style={styles.empty}><ShoppingBag size={42} color="#2E3192" /><Text style={styles.emptyTitle}>Your cart is empty</Text><Text style={styles.emptyText}>Add e-bikes from the shop and review them together before payment.</Text><TouchableOpacity style={styles.primary} onPress={onBack}><Text style={styles.primaryText}>Continue shopping</Text></TouchableOpacity></View> : <>
      <ScrollView contentContainerStyle={styles.list}>{items.map(({ product, quantity }) => <View style={styles.card} key={product.id}>
        <Image source={product.images?.[0]?.startsWith('https://') ? { uri: product.images[0] } : getProductAsset(product.image)} style={styles.image} resizeMode="contain" /><View style={styles.copy}><Text style={styles.name}>{product.name}</Text><Text style={styles.price}>₦{Number(product.price).toLocaleString()}</Text><View style={styles.controls}><TouchableOpacity onPress={() => setCartQuantity(product.id, quantity - 1).then(refresh)}><Minus size={16} color="#0A154F" /></TouchableOpacity><Text style={styles.quantity}>{quantity}</Text><TouchableOpacity onPress={() => setCartQuantity(product.id, quantity + 1).then(refresh)}><Plus size={16} color="#0A154F" /></TouchableOpacity><TouchableOpacity style={styles.delete} onPress={() => removeFromCart(product.id).then(refresh)}><Trash2 size={17} color="#DC2626" /></TouchableOpacity></View></View>
      </View>)}</ScrollView>
      <View style={styles.footer}><View><Text style={styles.subtotal}>Subtotal</Text><Text style={styles.total}>₦{total.toLocaleString()}</Text></View><TouchableOpacity style={styles.primary} onPress={() => onCheckout(items)}><Text style={styles.primaryText}>Checkout securely</Text></TouchableOpacity></View>
    </>}
  </View>;
}

const styles = StyleSheet.create({ container: { flex: 1, backgroundColor: '#F6F7FC' }, header: { padding: 20, paddingTop: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#FFF' }, title: { fontSize: 22, fontWeight: '800', color: '#0A154F' }, list: { padding: 18, gap: 12 }, card: { flexDirection: 'row', backgroundColor: '#FFF', borderRadius: 18, padding: 14, gap: 14, borderWidth: 1, borderColor: '#E6ECF5' }, image: { width: 92, height: 82 }, copy: { flex: 1 }, name: { color: '#0A154F', fontSize: 16, fontWeight: '800' }, price: { color: '#087F75', fontSize: 15, fontWeight: '700', marginTop: 5 }, controls: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 12 }, quantity: { fontWeight: '800', color: '#0A154F' }, delete: { marginLeft: 'auto' }, footer: { padding: 18, backgroundColor: '#FFF', borderTopWidth: 1, borderColor: '#E6ECF5', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, subtotal: { color: '#64748B', fontSize: 12 }, total: { color: '#0A154F', fontSize: 21, fontWeight: '900', marginTop: 3 }, primary: { backgroundColor: '#0A154F', borderRadius: 14, paddingHorizontal: 18, paddingVertical: 14 }, primaryText: { color: '#FFF', fontWeight: '800' }, empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 }, emptyTitle: { color: '#0A154F', fontSize: 22, fontWeight: '900', marginTop: 14 }, emptyText: { color: '#64748B', textAlign: 'center', lineHeight: 21, marginVertical: 10 } });
