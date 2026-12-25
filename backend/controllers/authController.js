import User from '../models/User.js';
import { verifyPassword, generateToken, hashPassword } from '../utils/auth.js';
import { normalizeAndValidatePhone } from '../utils/phone.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeRegex(value = '') {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function formatSafeUser(user) {
  return {
    id: user._id,
    name: user.name,
    email: user.email,
    phone: user.phone || '',
    role: user.role,
  };
}

// Helper to set JWT cookie
function setCookie(res, token) {
  res.cookie('token', token, {
    httpOnly: true,
    secure:   process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge:   7 * 24 * 60 * 60 * 1000, // 7 days
    path:     '/',
  });
}

export const login = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Missing email or password' });
    }

    const trimmedEmail = String(email).trim();
    const user = await User.findOne({
      email: { $regex: new RegExp(`^${escapeRegex(trimmedEmail)}$`, 'i') },
    });
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });

    const isPasswordValid = await verifyPassword(password, user.password);
    if (!isPasswordValid) return res.status(401).json({ error: 'Invalid credentials' });

    const token = generateToken({ id: user._id, role: user.role });
    setCookie(res, token);

    res.json({
      message: 'Login successful',
      user: formatSafeUser(user),
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

export const register = async (req, res) => {
  try {
    const { name, email, password, phone, countryCode, role } = req.body;

    if (!name || !String(name).trim() || !email || !password || !phone) {
      return res.status(400).json({ error: 'Full name, email, phone number, and password are required.' });
    }

    // Reject attempts to self-assign privileged roles on public registration
    if (role !== undefined && role !== '' && role !== 'user') {
      return res.status(403).json({
        error: 'Public registration is restricted to customer accounts only.',
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    if (!EMAIL_REGEX.test(normalizedEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    if (String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }

    const phoneResult = normalizeAndValidatePhone(phone, countryCode);
    if (!phoneResult.valid) {
      return res.status(400).json({ error: phoneResult.error });
    }

    const existingUser = await User.findOne({
      email: { $regex: new RegExp(`^${escapeRegex(normalizedEmail)}$`, 'i') },
    });
    if (existingUser) {
      return res.status(400).json({ error: 'An account with this email already exists' });
    }

    const hashedPassword = await hashPassword(password);

    const user = await User.create({
      name:     String(name).trim(),
      email:    normalizedEmail,
      password: hashedPassword,
      phone:    phoneResult.normalized,
      role:     'user',
    });

    const token = generateToken({ id: user._id, role: user.role });
    setCookie(res, token);

    res.status(201).json({
      message: 'Registration successful',
      user: formatSafeUser(user),
    });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

export const logout = async (req, res) => {
  try {
    res.cookie('token', '', { httpOnly: true, expires: new Date(0), path: '/' });
    res.json({ message: 'Logged out successfully' });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

export const getMe = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('-password');
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({
      user: formatSafeUser(user),
    });
  } catch (error) {
    console.error('Get me error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

export const updateProfile = async (req, res) => {
  try {
    const { phone, countryCode } = req.body;
    const phoneResult = normalizeAndValidatePhone(phone, countryCode);
    if (!phoneResult.valid) {
      return res.status(400).json({ error: phoneResult.error });
    }

    const user = await User.findByIdAndUpdate(
      req.user.id,
      { $set: { phone: phoneResult.normalized } },
      { new: true }
    ).select('-password');

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    return res.json({
      message: 'Phone number updated successfully',
      user: formatSafeUser(user),
    });
  } catch (error) {
    console.error('Update profile error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};
