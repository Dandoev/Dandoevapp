import { describe, it, expect } from 'vitest';
import { toWebBike } from '@/lib/catalogue';

describe('website catalogue: server bike → page bike', () => {
  it('converts database fields and text prices', () => {
    const b = toWebBike({
      id: 'b1', name: 'S-Series', brand: 'Dando', price: '850000.00', images: ['https://x/1.jpg'],
      rangeKm: 90, colors: ['Blue', 'Black'], weight: '75.5', chargingTime: '4.5', rating: '4.7',
      bnplMinDownPayment: 0, stockQuantity: 3, availability: 'in_stock', features: ['LED'],
    });
    expect(b.price).toBe(850000);
    expect(b.range).toBe(90);
    expect(b.color).toEqual(['Blue', 'Black']);
    expect(b.weight).toBe(75.5);
    expect(b.chargingTime).toBe(4.5);
    expect(b.rating).toBe(4.7);
    expect(b.images).toEqual(['https://x/1.jpg']);
  });

  it('fills safe defaults for a bike added without specs or photos', () => {
    const b = toWebBike({ id: 'b2', name: 'New', brand: 'Dando', price: '500000' });
    expect(b.images).toEqual([]);
    expect(b.color).toEqual([]);
    expect(b.features).toEqual([]);
    expect(b.range).toBe(0);
    expect(b.description).toBe('');
    expect(b.bnplEligible).toBe(true);
  });
});
