import User from '../models/User.js';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import Booking from '../models/Booking.js';
import MenuItem from '../models/MenuItem.js';
import { hashPassword } from '../utils/auth.js';

/**
 * Runs the development seed routine (wipes and populates sample data).
 * Extracted so both the admin HTTP endpoint and CLI seed script share one source of truth.
 */
export async function runSeed({ confirmation } = {}) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Database seeding is disabled in production.');
  }
  if (process.env.ALLOW_DESTRUCTIVE_SEED !== 'true') {
    throw new Error('Destructive seeding is disabled. Set ALLOW_DESTRUCTIVE_SEED=true explicitly.');
  }
  if (confirmation !== 'WIPE_DATABASE') {
    throw new Error('Destructive seeding requires explicit confirmation: WIPE_DATABASE.');
  }

  // 1. Wipe everything
  await Booking.deleteMany({});
  await MenuItem.deleteMany({});
  await Table.deleteMany({});
  await Restaurant.deleteMany({});
  await User.deleteMany({});

  // 2. Create Admin
  const adminPwd = await hashPassword('admin123');
  await User.create({
    name:     'Super Admin',
    email:    'admin@zerowait.com',
    password: adminPwd,
    phone:    '9000000001',
    role:     'admin',
  });

  // 3. Create Restaurant Owner account
  const ownerPwd = await hashPassword('restaurant123');
  const owner = await User.create({
    name:     'Spice Garden Owner',
    email:    'owner@zerowait.com',
    password: ownerPwd,
    phone:    '9000000002',
    role:     'restaurant',
  });

  // 4. Demo user
  const userPwd = await hashPassword('user123');
  await User.create({
    name:     'Demo User',
    email:    'user@zerowait.com',
    password: userPwd,
    phone:    '+919876543210',
    role:     'user',
  });

  // 5. Create a demo restaurant (no external Unsplash dependencies; safe local defaults on client)
  const restaurant = await Restaurant.create({
    name:              'Spice Garden',
    ownerId:           owner._id,
    ownerEmail:        'owner@zerowait.com',
    cuisineType:       'Indian',
    mapX:              50,
    mapY:              50,
    address:           '12 MG Road, Hyderabad',
    city:              'Hyderabad',
    rating:            4.5,
    totalReviews:      0,
    currentWaitTime:   10,
    isOpen:            true,
    imageUrl:          '',
    coverImage:        { url: '', publicId: '', provider: 'none' },
    logo:              { url: '', publicId: '', provider: 'none' },
    notifyViaEmail:    true,
    notifyViaWhatsApp: false,
  });

  // 6. Create tables for the restaurant
  const tableNames = ['Table 1', 'Table 2', 'Table 3', 'Table 4', 'Table 5'];
  const tables = await Table.insertMany(
    tableNames.map((name, i) => ({
      restaurantId:      restaurant._id,
      tableName:         name,
      seats:             [2, 4, 4, 6, 2][i],
      isAvailable:       true,
      operationalStatus: 'available',
    }))
  );

  // 7. Add menu items with local menu dish photos in frontend/public/menu/
  const staticDishImage = (filename) => ({
    url: `/menu/${filename}`,
    publicId: '',
    provider: 'external',
  });
  const menuItems = await MenuItem.insertMany([
    { restaurantId: restaurant._id, name: 'Veg Spring Rolls',  description: 'Crispy golden vegetable spring rolls with sweet chili dip.', category: 'starter', price: 199, originalPrice: 249, isVegetarian: true,  prepTime: 10, quantity: '4 Pieces', imageUrl: '/menu/veg-spring-rolls.jpg',  image: staticDishImage('veg-spring-rolls.jpg') },
    { restaurantId: restaurant._id, name: 'Chicken Tikka',     description: 'Charcoal-grilled boneless chicken marinated in spiced yogurt.', category: 'starter', price: 349, originalPrice: 399, isVegetarian: false, prepTime: 15, quantity: '6 Pieces', imageUrl: '/menu/chicken-tikka.jpg',     image: staticDishImage('chicken-tikka.jpg') },
    { restaurantId: restaurant._id, name: 'Paneer Tikka',      description: 'Smoky tandoori cottage cheese skewers with bell peppers.', category: 'starter', price: 299, originalPrice: 349, isVegetarian: true,  prepTime: 12, quantity: '6 Pieces', imageUrl: '/menu/paneer-tikka.jpg',      image: staticDishImage('paneer-tikka.jpg') },
    { restaurantId: restaurant._id, name: 'Butter Chicken',    description: 'Slow-simmered pulled tandoori chicken in velvety tomato cream.', category: 'main',    price: 449, originalPrice: 499, isVegetarian: false, prepTime: 20, quantity: '1 Plate',  imageUrl: '/menu/butter-chicken.jpg',    image: staticDishImage('butter-chicken.jpg') },
    { restaurantId: restaurant._id, name: 'Dal Makhani',       description: 'Slow-cooked black lentils finished with butter and cream.', category: 'main',    price: 329, originalPrice: 379, isVegetarian: true,  prepTime: 18, quantity: '1 Bowl',   imageUrl: '/menu/dal-makhani.jpg',       image: staticDishImage('dal-makhani.jpg') },
    { restaurantId: restaurant._id, name: 'Chicken Biryani',   description: 'Fragrant basmati rice layered with saffron and tender spiced chicken.', category: 'main',    price: 499, originalPrice: 549, isVegetarian: false, prepTime: 25, quantity: '1 Plate',  imageUrl: '/menu/chicken-biryani.jpg',   image: staticDishImage('chicken-biryani.jpg') },
    { restaurantId: restaurant._id, name: 'Veg Pulao',         description: 'Aromatic rice pilaf tossed with seasonal vegetables and whole spices.', category: 'main',    price: 279, originalPrice: 329, isVegetarian: true,  prepTime: 15, quantity: '1 Plate',  imageUrl: '/menu/veg-pulao.jpg',         image: staticDishImage('veg-pulao.jpg') },
    { restaurantId: restaurant._id, name: 'Gulab Jamun',       description: 'Warm khoya dumplings soaked in rose-cardamom syrup.', category: 'dessert', price: 149, originalPrice: 179, isVegetarian: true,  prepTime: 5,  quantity: '2 Pieces', imageUrl: '/menu/gulab-jamun.jpg',       image: staticDishImage('gulab-jamun.jpg') },
    { restaurantId: restaurant._id, name: 'Chocolate Brownie', description: 'Warm fudgy dark-chocolate brownie square.', category: 'dessert', price: 199, originalPrice: 229, isVegetarian: true,  prepTime: 8,  quantity: '1 Piece',  imageUrl: '/menu/chocolate-brownie.jpg', image: staticDishImage('chocolate-brownie.jpg') },
    { restaurantId: restaurant._id, name: 'Mango Lassi',       description: 'Chilled whipped mango and yogurt drink.', category: 'drink',   price: 149, originalPrice: 179, isVegetarian: true,  prepTime: 3,  quantity: '300ml',    imageUrl: '/menu/mango-lassi.jpg',       image: staticDishImage('mango-lassi.jpg') },
    { restaurantId: restaurant._id, name: 'Fresh Lime Soda',   description: 'Sparkling chilled limeade with mint.', category: 'drink',   price: 99,  originalPrice: 119, isVegetarian: true,  prepTime: 2,  quantity: '250ml',    imageUrl: '/menu/fresh-lime-soda.jpg',   image: staticDishImage('fresh-lime-soda.jpg') },
  ]);

  return {
    users: 3,
    restaurants: 1,
    tables: tables.length,
    menuItems: menuItems.length,
  };
}

export const seedDatabase = async (req, res) => {
  try {
    if (process.env.NODE_ENV === 'production') {
      return res.status(403).json({ error: 'Database seeding is disabled in production.' });
    }
    if (process.env.ALLOW_DESTRUCTIVE_SEED !== 'true') {
      return res.status(403).json({ error: 'Destructive seeding is not explicitly enabled.' });
    }
    if (req.body?.confirm !== 'WIPE_DATABASE') {
      return res.status(400).json({
        error: 'Destructive seeding requires confirm: "WIPE_DATABASE".',
      });
    }

    const summary = await runSeed({ confirmation: req.body.confirm });

    res.json({
      success: true,
      message: 'Database seeded successfully!',
      summary,
    });
  } catch (error) {
    console.error('Seed error:', error);
    res.status(500).json({ error: 'Failed to seed database: ' + error.message });
  }
};
