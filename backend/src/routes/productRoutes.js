const express = require('express');
const {
  getAllProducts,
  getProductById,
  getProductsByCategory
} = require('../controllers/productController');

const router = express.Router();

// @route   GET /api/products
// @desc    Get all products with optional filtering, sorting, and pagination
// @access  Public
// @query   page, limit, category, minPrice, maxPrice, inStock, sortBy, sortOrder, search
router.get('/', getAllProducts);

// @route   GET /api/products/category/:category
// @desc    Get products by category
// @access  Public
// @params  category
router.get('/category/:category', getProductsByCategory);

// @route   GET /api/products/:id
// @desc    Get single product by ID
// @access  Public
// @params  id
router.get('/:id', getProductById);

module.exports = router;