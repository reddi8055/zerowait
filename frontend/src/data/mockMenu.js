// mockMenu.js — local fallback menu constants without external stock dependencies.

export const DEFAULT_MENU = [
  { _id: 'mock-s1', category: 'starter', name: 'Veg Spring Rolls',  price: 199, originalPrice: 249, isVegetarian: true,  prepTime: 10, quantity: '4 Pieces', imageUrl: '/placeholders/food-starter.svg' },
  { _id: 'mock-s2', category: 'starter', name: 'Chicken Tikka',     price: 349, originalPrice: 399, isVegetarian: false, prepTime: 15, quantity: '6 Pieces', imageUrl: '/placeholders/food-starter.svg' },
  { _id: 'mock-s3', category: 'starter', name: 'Paneer Tikka',      price: 299, originalPrice: 349, isVegetarian: true,  prepTime: 12, quantity: '6 Pieces', imageUrl: '/placeholders/food-starter.svg' },
  { _id: 'mock-m1', category: 'main',    name: 'Butter Chicken',    price: 449, originalPrice: 499, isVegetarian: false, prepTime: 20, quantity: '1 Plate',  imageUrl: '/placeholders/food-main.svg' },
  { _id: 'mock-m2', category: 'main',    name: 'Dal Makhani',       price: 329, originalPrice: 379, isVegetarian: true,  prepTime: 18, quantity: '1 Bowl',   imageUrl: '/placeholders/food-main.svg' },
  { _id: 'mock-m3', category: 'main',    name: 'Chicken Biryani',   price: 499, originalPrice: 549, isVegetarian: false, prepTime: 25, quantity: '1 Plate',  imageUrl: '/placeholders/food-main.svg' },
  { _id: 'mock-m4', category: 'main',    name: 'Veg Pulao',         price: 279, originalPrice: 329, isVegetarian: true,  prepTime: 15, quantity: '1 Plate',  imageUrl: '/placeholders/food-main.svg' },
  { _id: 'mock-d1', category: 'dessert', name: 'Gulab Jamun',       price: 149, originalPrice: 179, isVegetarian: true,  prepTime: 5,  quantity: '2 Pieces', imageUrl: '/placeholders/food-dessert.svg' },
  { _id: 'mock-d2', category: 'dessert', name: 'Chocolate Brownie', price: 199, originalPrice: 229, isVegetarian: true,  prepTime: 8,  quantity: '1 Piece',  imageUrl: '/placeholders/food-dessert.svg' },
  { _id: 'mock-dr1', category: 'drink',  name: 'Mango Lassi',       price: 149, originalPrice: 179, isVegetarian: true,  prepTime: 3,  quantity: '300ml',    imageUrl: '/placeholders/food-drink.svg' },
  { _id: 'mock-dr2', category: 'drink',  name: 'Fresh Lime Soda',   price: 99,  originalPrice: 119, isVegetarian: true,  prepTime: 2,  quantity: '250ml',    imageUrl: '/placeholders/food-drink.svg' },
];

export const CATEGORY_LABELS = {
  starter: 'Starters',
  main:    'Mains',
  dessert: 'Desserts',
  drink:   'Drinks',
};
