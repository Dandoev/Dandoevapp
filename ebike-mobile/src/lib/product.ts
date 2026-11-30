export type ProductType = 'bike' | 'battery' | 'charger';
export type DeliveryType = 'pickup' | 'delivery_lagos' | 'delivery_outside';

export interface Product {
  id: string;
  type: ProductType;
  name: string;
  brand: string;
  model: string;
  category: string;
  price: number;
  weeklyRate: number;
  dailyRate: number;
  image: string;
  images: string[];
  motorPower?: number;
  batteryCapacity?: number;
  voltage?: number;
  rangeKm?: number;
  topSpeed?: number;
  weight?: number;
  warranty: string;
  rating: number;
  reviewCount: number;
  inStock: boolean;
  stockQuantity?: number;
  availability?: 'in_stock' | 'out_of_stock' | 'pre_order';
  features: string[];
  description: string;
}

export interface PriceBreakdown {
  basePrice: number;
  deliveryType: DeliveryType;
  deliveryFee: number;
  insuranceFee: number;
  serviceFee: number;
  insurance: number;
  registration: number;
  gpsTelematics: number;
  delivery: number;
  totalOutright: number;
  isBnplEligible: boolean;
  totalFinanced?: number;
  tenureMonths?: number;
  monthlyInterest?: number;
  totalInterest?: number;
  totalRepayable?: number;
  weeklyDeduction?: number;
  compulsorySavingsSweepWeekly?: number;
}

export function getProductPriceBreakdown(
  product: Product,
  tenureMonths = 12,
  deliveryType: DeliveryType = 'pickup',
): PriceBreakdown {
  const basePrice = product.price;
  const deliveryFee = deliveryType === 'pickup' ? 0 : deliveryType === 'delivery_lagos' ? 20_000 : 50_000;
  const insuranceFee = Math.round(basePrice * 0.1);
  const totalOutright = basePrice + insuranceFee + deliveryFee;

  if (product.type !== 'bike') {
    return {
      basePrice, deliveryType, deliveryFee, insuranceFee, serviceFee: 0,
      insurance: insuranceFee, registration: 0, gpsTelematics: 0,
      delivery: deliveryFee, totalOutright, isBnplEligible: false,
    };
  }

  const serviceFee = 20_000;
  const totalFinanced = basePrice + insuranceFee + serviceFee + deliveryFee;
  const monthlyRate = 0.04;
  const totalInterest = Math.round(totalFinanced * monthlyRate * tenureMonths);
  const totalRepayable = totalFinanced + totalInterest;
  const weeks = Math.round(tenureMonths * 4.33);

  return {
    basePrice, deliveryType, deliveryFee, insuranceFee, serviceFee,
    insurance: insuranceFee, registration: 0, gpsTelematics: 0,
    delivery: deliveryFee, totalOutright, isBnplEligible: true,
    totalFinanced, tenureMonths,
    monthlyInterest: Math.round(totalFinanced * monthlyRate),
    totalInterest, totalRepayable,
    weeklyDeduction: Math.round(totalRepayable / weeks),
    compulsorySavingsSweepWeekly: 0,
  };
}

// Temporary type alias keeps existing screen prop names stable while the
// former demo store is removed. It contains no mock data or fallback behavior.
export type DemoProduct = Product;
