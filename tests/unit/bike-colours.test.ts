import { describe, expect, it } from 'vitest';
import { inColourFirst, orderedColour } from '@/lib/bike-colours';
import { createLoanSchema, createOrderSchema } from '@/lib/schemas';

describe('the colour a customer chose', () => {
  it('is saved as staff spelled it', () => {
    expect(orderedColour(['Black', 'Matte Blue'], ' matte blue ')).toBe('Matte Blue');
  });
  it('is the only colour when there is one, and unknown when an older app did not ask', () => {
    expect(orderedColour(['Black'], undefined)).toBe('Black');
    expect(orderedColour(['Black', 'Red'], undefined)).toBeNull();
    expect(orderedColour([], 'Red')).toBeNull();
  });
  it('is refused when the bike does not come in it', () => {
    expect(orderedColour(['Black', 'Red'], 'Green')).toBeUndefined();
  });
  it('is kept by the order and application checks', () => {
    const order = createOrderSchema.parse({ items: [{ bikeId: 'b', quantity: 1, color: 'Red' }], paymentMethod: 'card', deliveryType: 'pickup', deliveryPhone: '08031234567' });
    expect(order.items![0].color).toBe('Red');
    expect(createLoanSchema.shape.color.parse('Red')).toBe('Red');
  });
  it('puts bikes in that colour first for staff, without hiding the others', () => {
    const units = [{ id: 1, color: 'Black' }, { id: 2, color: null }, { id: 3, color: 'red' }];
    expect(inColourFirst(units, 'Red').map((u) => u.id)).toEqual([3, 1, 2]);
    expect(inColourFirst(units, null)).toEqual(units);
  });
});
