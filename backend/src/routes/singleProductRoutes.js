const express = require('express');
const {
  getProductById,
  getProductReviews,
  getProductAvailability
} = require('../controllers/singleProductController');

const router = express.Router();

// @route   GET /api/products/:id
// @desc    Get single product by ID with detailed information
// @access  Public
// @params  id (product ObjectId)
// @query   includeViews, includeRelated, relatedLimit
router.get('/:id', getProductById);

// @route   GET /api/products/:id/reviews
// @desc    Get product reviews and ratings
// @access  Public
// @params  id (product ObjectId)
// @query   page, limit, sortBy, sortOrder, rating
router.get('/:id/reviews', getProductReviews);

// @route   GET /api/products/:id/availability
// @desc    Get product availability and stock information
// @access  Public
// @params  id (product ObjectId)
router.get('/:id/availability', getProductAvailability);

module.exports = router;