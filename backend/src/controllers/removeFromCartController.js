const Cart = require('../models/Cart');
const Product = require('../models/Product');
const CartHistory = require('../models/CartHistory');
const WishlistItem = require('../models/WishlistItem');
const mongoose = require('mongoose');

/**
 * Remove a product from the shopping cart
 * @route DELETE /api/cart/:productId
 * @access Private/Public (with session)
 */
const removeFromCart = async (req, res, next) => {
  try {
    const { productId } = req.params;
    const {
      variant = {},
      removeAll = false,
      moveToWishlist = false
    } = req.body;

    const userId = req.user?.id;
    const sessionId = req.headers['x-session-id'] || req.sessionID;

    // Validation
    if (!productId) {
      return res.status(400).json({
        success: false,
        message: 'Product ID is required'
      });
    }

    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid product ID format'
      });
    }

    if (!userId && !sessionId) {
      return res.status(400).json({
        success: false,
        message: 'User authentication or session ID is required'
      });
    }

    // Find user's cart
    const cart = await Cart.findByUserOrSession(userId, sessionId);
    
    if (!cart) {
      return res.status(404).json({
        success: false,
        message: 'Cart not found'
      });
    }

    if (cart.items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Cart is empty'
      });
    }

    // Find the item to remove
    let itemToRemoveIndex = -1;
    let itemToRemove = null;

    if (removeAll) {
      // Remove all instances of the product regardless of variant
      const itemsToRemove = cart.items.filter(item => 
        item.product.toString() === productId
      );
      
      if (itemsToRemove.length === 0) {
        return res.status(404).json({
          success: false,
          message: 'Product not found in cart'
        });
      }

      // Remove all instances
      cart.items = cart.items.filter(item => 
        item.product.toString() !== productId
      );

      itemToRemove = {
        product: productId,
        totalQuantityRemoved: itemsToRemove.reduce((sum, item) => sum + item.quantity, 0),
        totalPriceRemoved: itemsToRemove.reduce((sum, item) => sum + item.totalPrice, 0),
        variantsRemoved: itemsToRemove.length
      };
    } else {
      // Find specific item by product ID and variant
      itemToRemoveIndex = cart.items.findIndex(item => {
        return item.product.toString() === productId &&
               JSON.stringify(item.selectedVariant) === JSON.stringify(variant);
      });

      if (itemToRemoveIndex === -1) {
        return res.status(404).json({
          success: false,
          message: 'Product with specified variant not found in cart',
          data: {
            productId,
            requestedVariant: variant,
            availableVariants: cart.items
              .filter(item => item.product.toString() === productId)
              .map(item => item.selectedVariant)
          }
        });
      }

      itemToRemove = cart.items[itemToRemoveIndex];
      
      // Remove the specific item
      cart.items.splice(itemToRemoveIndex, 1);
    }

    // Store cart totals before update for history
    const cartTotalBefore = cart.grandTotal;

    // Recalculate cart totals
    cart.calculateTotals();

    // Get product details for response and history
    const product = await Product.findById(productId).select('name sku price imageUrl').lean();

    // Move to wishlist if requested and user is authenticated
    if (moveToWishlist && userId && product) {
      try {
        const wishlistItem = {
          user: userId,
          product: productId,
          selectedVariant: removeAll ? {} : variant,
          priceAtTimeOfAdd: product.price,
          source: getRequestSource(req),
          notes: 'Moved from cart'
        };

        await WishlistItem.findOneAndUpdate(
          { user: userId, product: productId },
          wishlistItem,
          { upsert: true, new: true }
        );
      } catch (wishlistError) {
        console.error('Error moving item to wishlist:', wishlistError);
        // Don't fail the cart operation if wishlist operation fails
      }
    }

    // Save updated cart
    await cart.save();

    // Log the action in cart history
    try {
      const historyData = {
        user: userId,
        sessionId: userId ? null : sessionId,
        cart: cart._id,
        action: 'item_removed',
        productId,
        productName: product?.name,
        productSku: product?.sku,
        previousQuantity: removeAll ? itemToRemove.totalQuantityRemoved : itemToRemove.quantity,
        newQuantity: 0,
        unitPrice: removeAll ? 0 : itemToRemove.unitPrice,
        totalPriceChange: removeAll ? -itemToRemove.totalPriceRemoved : -itemToRemove.totalPrice,
        variant: removeAll ? null : variant,
        cartTotalBefore,
        cartTotalAfter: cart.grandTotal,
        metadata: {
          source: getRequestSource(req),
          deviceType: getDeviceType(req.headers['user-agent']),
          ipAddress: req.ip || req.connection.remoteAddress,
          userAgent: req.headers['user-agent']
        }
      };

      await CartHistory.logAction(historyData);
    } catch (historyError) {
      console.error('Error logging cart history:', historyError);
      // Don't fail the operation if history logging fails
    }

    // Prepare response data
    const responseData = {
      cart: {
        _id: cart._id,
        totalItems: cart.totalItems,
        totalQuantity: cart.totalQuantity,
        subtotal: cart.subtotal,
        totalDiscount: cart.totalDiscount,
        grandTotal: cart.grandTotal,
        currency: cart.currency,
        isEmpty: cart.items.length === 0
      },
      removedItem: {
        productId,
        productName: product?.name,
        quantityRemoved: removeAll ? itemToRemove.totalQuantityRemoved : itemToRemove.quantity,
        priceRemoved: removeAll ? itemToRemove.totalPriceRemoved : itemToRemove.totalPrice,
        variant: removeAll ? 'all variants' : variant,
        wasLastItem: cart.items.length === 0
      },
      savings: {
        amountSaved: cartTotalBefore - cart.grandTotal,
        percentageSaved: cartTotalBefore > 0 ? 
          ((cartTotalBefore - cart.grandTotal) / cartTotalBefore * 100).toFixed(2) : 0
      }
    };

    // Add wishlist confirmation if item was moved
    if (moveToWishlist && userId) {
      responseData.wishlistStatus = {
        movedToWishlist: true,
        message: 'Item moved to wishlist successfully'
      };
    }

    // Get recommendations for similar products if cart becomes empty
    if (cart.items.length === 0) {
      const recommendations = await getSimilarProducts(productId);
      responseData.recommendations = recommendations;
    }

    const statusCode = cart.items.length === 0 ? 200 : 200;
    const message = removeAll 
      ? `All variants of product removed from cart successfully`
      : `Product removed from cart successfully`;

    res.status(statusCode).json({
      success: true,
      message,
      data: responseData
    });

  } catch (error) {
    console.error('Error in removeFromCart:', error);
    
    // Handle specific errors
    if (error.name === 'CastError') {
      return res.status(400).json({
        success: false,
        message: 'Invalid product ID format'
      });
    }
    
    next(error);
  }
};

/**
 * Remove multiple items from cart
 * @route DELETE /api/cart/bulk
 * @access Private/Public (with session)
 */
const bulkRemoveFromCart = async (req, res, next) => {
  try {
    const { items } = req.body;
    const userId = req.user?.id;
    const sessionId = req.headers['x-session-id'] || req.sessionID;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Items array is required and must not be empty'
      });
    }

    if (items.length > 20) {
      return res.status(400).json({
        success: false,
        message: 'Cannot remove more than 20 items at once'
      });
    }

    const cart = await Cart.findByUserOrSession(userId, sessionId);
    
    if (!cart) {
      return res.status(404).json({
        success: false,
        message: 'Cart not found'
      });
    }

    const results = {
      successful: [],
      failed: [],
      totalRemoved: 0,
      totalValueRemoved: 0
    };

    const cartTotalBefore = cart.grandTotal;

    // Process each item to remove
    for (const [index, item] of items.entries()) {
      try {
        if (!item.productId || !mongoose.Types.ObjectId.isValid(item.productId)) {
          results.failed.push({
            index,
            item,
            error: 'Invalid or missing product ID'
          });
          continue;
        }

        const itemIndex = cart.items.findIndex(cartItem => {
          return cartItem.product.toString() === item.productId &&
                 JSON.stringify(cartItem.selectedVariant) === JSON.stringify(item.variant || {});
        });

        if (itemIndex === -1) {
          results.failed.push({
            index,
            item,
            error: 'Product not found in cart'
          });
          continue;
        }

        const removedItem = cart.items[itemIndex];
        cart.items.splice(itemIndex, 1);

        results.successful.push({
          index,
          productId: item.productId,
          quantityRemoved: removedItem.quantity,
          priceRemoved: removedItem.totalPrice
        });

        results.totalRemoved += removedItem.quantity;
        results.totalValueRemoved += removedItem.totalPrice;

      } catch (itemError) {
        results.failed.push({
          index,
          item,
          error: itemError.message
        });
      }
    }

    // Recalculate cart totals
    cart.calculateTotals();
    await cart.save();

    const hasFailures = results.failed.length > 0;
    const statusCode = hasFailures ? (results.successful.length > 0 ? 207 : 400) : 200;

    res.status(statusCode).json({
      success: !hasFailures || results.successful.length > 0,
      message: hasFailures 
        ? `${results.successful.length} items removed successfully, ${results.failed.length} items failed`
        : `${results.successful.length} items removed successfully`,
      data: {
        ...results,
        cart: {
          _id: cart._id,
          totalItems: cart.totalItems,
          totalQuantity: cart.totalQuantity,
          subtotal: cart.subtotal,
          grandTotal: cart.grandTotal,
          currency: cart.currency
        },
        savings: {
          amountSaved: cartTotalBefore - cart.grandTotal,
          percentageSaved: cartTotalBefore > 0 ? 
            ((cartTotalBefore - cart.grandTotal) / cartTotalBefore * 100).toFixed(2) : 0
        }
      }
    });

  } catch (error) {
    console.error('Error in bulkRemoveFromCart:', error);
    next(error);
  }
};

/**
 * Clear entire cart
 * @route DELETE /api/cart/clear
 * @access Private/Public (with session)
 */
const clearCart = async (req, res, next) => {
  try {
    const userId = req.user?.id;
    const sessionId = req.headers['x-session-id'] || req.sessionID;
    const { moveToWishlist = false } = req.body;

    const cart = await Cart.findByUserOrSession(userId, sessionId);
    
    if (!cart) {
      return res.status(404).json({
        success: false,
        message: 'Cart not found'
      });
    }

    if (cart.items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Cart is already empty'
      });
    }

    const cartTotalBefore = cart.grandTotal;
    const itemsCount = cart.totalItems;
    const totalQuantity = cart.totalQuantity;

    // Move items to wishlist if requested and user is authenticated
    if (moveToWishlist && userId) {
      try {
        const wishlistPromises = cart.items.map(async (item) => {
          const product = await Product.findById(item.product).select('price').lean();
          
          return WishlistItem.findOneAndUpdate(
            { user: userId, product: item.product },
            {
              user: userId,
              product: item.product,
              selectedVariant: item.selectedVariant,
              priceAtTimeOfAdd: product?.price || item.unitPrice,
              source: getRequestSource(req),
              notes: 'Moved from cleared cart'
            },
            { upsert: true, new: true }
          );
        });

        await Promise.all(wishlistPromises);
      } catch (wishlistError) {
        console.error('Error moving items to wishlist:', wishlistError);
        // Continue with cart clearing even if wishlist operation fails
      }
    }

    // Clear the cart
    cart.clearCart();
    await cart.save();

    // Log the action
    try {
      await CartHistory.logAction({
        user: userId,
        sessionId: userId ? null : sessionId,
        cart: cart._id,
        action: 'cart_cleared',
        cartTotalBefore,
        cartTotalAfter: 0,
        metadata: {
          source: getRequestSource(req),
          deviceType: getDeviceType(req.headers['user-agent']),
          ipAddress: req.ip || req.connection.remoteAddress,
          userAgent: req.headers['user-agent']
        }
      });
    } catch (historyError) {
      console.error('Error logging cart history:', historyError);
    }

    res.status(200).json({
      success: true,
      message: 'Cart cleared successfully',
      data: {
        clearedItems: {
          count: itemsCount,
          totalQuantity: totalQuantity,
          totalValue: cartTotalBefore
        },
        cart: {
          _id: cart._id,
          totalItems: 0,
          totalQuantity: 0,
          subtotal: 0,
          grandTotal: 0,
          currency: cart.currency,
          isEmpty: true
        },
        ...(moveToWishlist && userId && {
          wishlistStatus: {
            movedToWishlist: true,
            message: 'Items moved to wishlist successfully'
          }
        })
      }
    });

  } catch (error) {
    console.error('Error in clearCart:', error);
    next(error);
  }
};

// Helper function to get similar products
async function getSimilarProducts(productId) {
  try {
    const originalProduct = await Product.findById(productId).select('category').lean();
    
    if (!originalProduct) return [];

    const similarProducts = await Product.find({
      _id: { $ne: productId },
      category: originalProduct.category,
      isActive: true,
      inStock: true
    })
    .select('name price imageUrl category')
    .limit(4)
    .lean();

    return similarProducts;
  } catch (error) {
    console.error('Error getting similar products:', error);
    return [];
  }
}

// Helper function to get request source
function getRequestSource(req) {
  const userAgent = req.headers['user-agent'] || '';
  
  if (userAgent.includes('Mobile')) return 'mobile_app';
  if (req.headers['x-api-key']) return 'api';
  return 'web';
}

// Helper function to get device type
function getDeviceType(userAgent) {
  if (!userAgent) return 'desktop';
  
  if (/Mobile|Android|iPhone/.test(userAgent)) return 'mobile';
  if (/Tablet|iPad/.test(userAgent)) return 'tablet';
  return 'desktop';
}

module.exports = {
  removeFromCart,
  bulkRemoveFromCart,
  clearCart
};