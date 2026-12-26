import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { requireConfiguredSecret } from './securityConfig.js';

export const hashPassword = async (password) => {
  return await bcrypt.hash(password, 10);
};

export const verifyPassword = async (password, hashedPassword) => {
  return await bcrypt.compare(password, hashedPassword);
};

export const generateToken = (payload) => {
  return jwt.sign(payload, requireConfiguredSecret('JWT_SECRET'), { expiresIn: '7d' });
};

export const verifyToken = (token) => {
  try {
    return jwt.verify(token, requireConfiguredSecret('JWT_SECRET'));
  } catch (error) {
    return null;
  }
};
