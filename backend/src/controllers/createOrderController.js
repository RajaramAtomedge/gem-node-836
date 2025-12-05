const Order = require('../models/Order');
const OrderPayment = require('../models/OrderPayment');
const Cart = require('../models/Cart');
const Product = require('../models/Product');
const User = require('../models/User');
const mongoose = require('mongoose');

/**
 * Create a new order for the authenticated user
 * @route POST /api/orders
 * @access Private
 */
const createOrder = async (req, res, next) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  
  try {
    const userId = req.user.id;
    const {
      cartId,
      shippingAddress,
      billingAddress,
      paymentMethod,
      shippingMethod = 'standard',
      customerNotes = '',
      useSavedAddress = false,
      saveAddressForFuture = false
    } = req.body;

    // Validation
    if (!shippingAddress && !useSavedAddress) {
      return res.status(400).json({
        success: false,
        message: 'Shipping address is required'
      });
    }

    if (!paymentMethod) {
      return res.status(400).json({
        success: false,
        message: 'Payment method is required'
      });
    }

    // Get user details
    const user = await User.findById(userId).session(session);
    if (!user) {
      await session.abortTransaction();
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Get cart
    let cart;
    if (cartId) {
      cart = await Cart.findOne({ _id: cartId, user: userId }).session(session);
    } else {
      cart = await Cart.findOne({ user: userId, status: 'active' }).session(session);
    }

    if (!cart || cart.items.length === 0) {
      await session.abortTransaction();
      return res.status(400).json({
        success: false,
        message: 'Cart is empty or not found'
      });
    }

    // Validate cart items and stock
    const stockValidation = await validateCartStock(cart, session);
    if (!stockValidation.isValid) {
      await session.abortTransaction();
      return res.status(400).json({
        success: false,
        message: 'Stock validation failed',
        errors: stockValidation.errors
      });
    }

    // Calculate order totals
    const orderCalculation = await calculateOrderTotals(cart, shippingMethod);
    
    // Validate payment amount
    if (paymentMethod.amount && Math.abs(paymentMethod.amount - orderCalculation.totalAmount) > 0.01) {
      await session.abortTransaction();
      return res.status(400).json({
        success: false,
        message: 'Payment amount does not match order total'
      });
    }

    // Prepare shipping address
    const finalShippingAddress = useSavedAddress 
      ? user.address 
      : validateAndFormatAddress(shippingAddress);
    
    if (!finalShippingAddress) {
      await session.abortTransaction();
      return res.status(400).json({
        success: false,
        message: 'Invalid shipping address'
      });
    }

    // Prepare billing address (use shipping if not provided)
    const finalBillingAddress = billingAddress 
      ? validateAndFormatAddress(billingAddress)
      : finalShippingAddress;

    // Create order items with product snapshots
    const orderItems = await Promise.all(
      cart.items.map(async (cartItem) => {
        const product = await Product.findById(cartItem.product).session(session);
        
        return {
          product: cartItem.product,
          productSnapshot: {
            name: product.name,
            description: product.description,
            sku: product.sku,
            brand: product.brand,
            category: product.category,
            imageUrl: product.imageUrl,
            specifications: product.specifications
          },
          quantity: cartItem.quantity,
          unitPrice: cartItem.unitPrice,
          totalPrice: cartItem.totalPrice,
          selectedVariant: cartItem.selectedVariant,
          discountApplied: cartItem.discountApplied || 0,
          discountAmount: cartItem.discountAmount || 0,
          status: 'pending'
        };
      })
    );

    // Create order
    const orderData = {
      user: userId,
      items: orderItems,
      subtotal: orderCalculation.subtotal,
      discountTotal: orderCalculation.discountTotal,
      taxAmount: orderCalculation.taxAmount,
      taxRate: orderCalculation.taxRate,
      shippingCost: orderCalculation.shippingCost,
      totalAmount: orderCalculation.totalAmount,
      currency: cart.currency || 'USD',
      status: 'pending',
      shippingAddress: finalShippingAddress,
      billingAddress: finalBillingAddress,
      paymentInfo: {
        paymentMethod: paymentMethod.type,
        paymentStatus: 'pending',
        paymentGateway: paymentMethod.provider || 'stripe'
      },
      shippingInfo: {
        method: shippingMethod,
        cost: orderCalculation.shippingCost,
        estimatedDelivery: calculateEstimatedDelivery(shippingMethod)
      },
      appliedCoupons: cart.appliedCoupons || [],
      customerNotes,
      orderSource: getOrderSource(req),
      deviceInfo: {
        type: getDeviceType(req.headers['user-agent']),
        browser: getBrowser(req.headers['user-agent']),
        os: getOS(req.headers['user-agent']),
        ipAddress: req.ip || req.connection.remoteAddress,
        userAgent: req.headers['user-agent']
      },
      estimatedDelivery: calculateEstimatedDelivery(shippingMethod)
    };

    const order = new Order(orderData);
    await order.save({ session });

    // Create payment transaction
    const paymentTransaction = await createPaymentTransaction({
      order: order._id,
      user: userId,
      amount: orderCalculation.totalAmount,
      currency: order.currency,
      paymentMethod,
      metadata: {
        ipAddress: req.ip || req.connection.remoteAddress,
        userAgent: req.headers['user-agent'],
        sessionId: req.sessionID
      }
    }, session);

    // Reserve stock
    await reserveStock(cart.items, session);

    // Save address for future if requested
    if (saveAddressForFuture && !useSavedAddress) {
      user.address = finalShippingAddress;
      await user.save({ session });
    }

    // Mark cart as converted
    cart.status = 'converted';
    await cart.save({ session });

    // Commit transaction
    await session.commitTransaction();

    // Process payment (this would typically be async)
    try {
      const paymentResult = await processPayment(paymentTransaction, paymentMethod);
      
      if (paymentResult.success) {
        await order.updateStatus('confirmed', 'Payment processed successfully');
        await paymentTransaction.updateStatus('succeeded');
      } else {
        await order.updateStatus('cancelled', 'Payment failed');
        await paymentTransaction.updateStatus('failed', {
          failureReason: paymentResult.error
        });
      }
    } catch (paymentError) {
      console.error('Payment processing error:', paymentError);
      // Don't fail the order creation, but mark payment as failed
      await order.updateStatus('cancelled', 'Payment processing error');
      await paymentTransaction.updateStatus('failed');
    }

    // Populate order for response
    await order.populate([
      {
        path: 'items.product',
        select: 'name imageUrl category sku'
      }
    ]);

    // Send order confirmation (placeholder)
    try {
      await sendOrderConfirmationEmail(user.email, order);
    } catch (emailError) {
      console.error('Failed to send order confirmation email:', emailError);
    }

    // Prepare response
    const response = {
      order: {
        _id: order._id,
        orderNumber: order.orderNumber,
        formattedOrderNumber: `#${order.orderNumber}`,
        status: order.status,
        totalAmount: order.totalAmount,
        currency: order.currency,
        items: order.items,
        shippingAddress: order.shippingAddress,
        shippingInfo: order.shippingInfo,
        paymentInfo: {
          paymentMethod: order.paymentInfo.paymentMethod,
          paymentStatus: order.paymentInfo.paymentStatus
        },
        estimatedDelivery: order.estimatedDelivery,
        createdAt: order.createdAt,
        progressPercentage: 25 // Confirmed status
      },
      payment: {
        transactionId: paymentTransaction.transactionId,
        status: paymentTransaction.status,
        amount: paymentTransaction.amount,
        currency: paymentTransaction.currency
      },
      nextSteps: getNextSteps(order.status)
    };

    res.status(201).json({
      success: true,
      message: 'Order created successfully',
      data: response
    });

  } catch (error) {
    await session.abortTransaction();
    console.error('Error in createOrder:', error);
    
    // Handle specific errors
    if (error.name === 'ValidationError') {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: Object.values(error.errors).map(err => err.message)
      });
    }
    
    next(error);
  } finally {
    session.endSession();
  }
};

// Helper function to validate cart stock
async function validateCartStock(cart, session) {
  const errors = [];
  let isValid = true;

  for (const item of cart.items) {
    const product = await Product.findById(item.product).session(session);
    
    if (!product) {
      errors.push(`Product ${item.product} not found`);
      isValid = false;
      continue;
    }

    if (!product.isActive) {
      errors.push(`Product ${product.name} is no longer available`);
      isValid = false;
      continue;
    }

    if (!product.inStock || product.stockQuantity < item.quantity) {
      errors.push(`Insufficient stock for ${product.name}. Available: ${product.stockQuantity}, Requested: ${item.quantity}`);
      isValid = false;
      continue;
    }

    // Check if price has changed significantly (more than 5%)
    const priceChangePercentage = Math.abs(product.price - item.unitPrice) / item.unitPrice;
    if (priceChangePercentage > 0.05) {
      errors.push(`Price changed for ${product.name}. Current: $${product.price}, Cart: $${item.unitPrice}`);
      isValid = false;
    }
  }

  return { isValid, errors };
}

// Helper function to calculate order totals
async function calculateOrderTotals(cart, shippingMethod) {
  const subtotal = cart.subtotal;
  const discountTotal = cart.totalDiscount;
  const taxRate = 0.08; // 8% tax rate
  const taxableAmount = Math.max(0, subtotal - discountTotal);
  const taxAmount = taxableAmount * taxRate;
  
  const shippingRates = {
    standard: 5.99,
    express: 12.99,
    overnight: 24.99,
    pickup: 0
  };
  
  let shippingCost = shippingRates[shippingMethod] || shippingRates.standard;
  
  // Free shipping for orders over $75
  if (subtotal >= 75) {
    shippingCost = 0;
  }
  
  const totalAmount = subtotal - discountTotal + taxAmount + shippingCost;
  
  return {
    subtotal,
    discountTotal,
    taxAmount,
    taxRate,
    shippingCost,
    totalAmount
  };
}

// Helper function to validate and format address
function validateAndFormatAddress(address) {
  if (!address || typeof address !== 'object') return null;
  
  const required = ['fullName', 'email', 'phone', 'addressLine1', 'city', 'state', 'zipCode', 'country'];
  
  for (const field of required) {
    if (!address[field] || address[field].toString().trim() === '') {
      return null;
    }
  }
  
  return {
    fullName: address.fullName.trim(),
    email: address.email.toLowerCase().trim(),
    phone: address.phone.trim(),
    addressLine1: address.addressLine1.trim(),
    addressLine2: address.addressLine2?.trim() || '',
    city: address.city.trim(),
    state: address.state.trim(),
    zipCode: address.zipCode.trim(),
    country: address.country.trim()
  };
}

// Helper function to create payment transaction
async function createPaymentTransaction(data, session) {
  const transactionId = `txn_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  const providerTransactionId = `pi_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  
  const paymentTransaction = new OrderPayment({
    transactionId,
    providerTransactionId,
    order: data.order,
    user: data.user,
    amount: data.amount,
    currency: data.currency,
    paymentMethod: {
      type: data.paymentMethod.type,
      provider: data.paymentMethod.provider || 'stripe',
      cardDetails: data.paymentMethod.cardDetails,
      billingAddress: data.paymentMethod.billingAddress
    },
    status: 'pending',
    metadata: data.metadata
  });
  
  return await paymentTransaction.save({ session });
}

// Helper function to reserve stock
async function reserveStock(cartItems, session) {
  for (const item of cartItems) {
    await Product.findByIdAndUpdate(
      item.product,
      { $inc: { stockQuantity: -item.quantity } },
      { session }
    );
  }
}

// Helper function to calculate estimated delivery
function calculateEstimatedDelivery(shippingMethod) {
  const deliveryDays = {
    standard: 5,
    express: 2,
    overnight: 1,
    pickup: 0
  };
  
  const days = deliveryDays[shippingMethod] || 5;
  const estimatedDate = new Date();
  estimatedDate.setDate(estimatedDate.getDate() + days);
  
  return estimatedDate;
}

// Helper function to process payment (placeholder)
async function processPayment(paymentTransaction, paymentMethod) {
  // Simulate payment processing
  await new Promise(resolve => setTimeout(resolve, 1000));
  
  // Simulate 95% success rate
  const success = Math.random() > 0.05;
  
  if (success) {
    return {
      success: true,
      transactionId: paymentTransaction.providerTransactionId
    };
  } else {
    return {
      success: false,
      error: {
        code: 'card_declined',
        message: 'Your card was declined',
        declineCode: 'insufficient_funds'
      }
    };
  }
}

// Helper function to send order confirmation email (placeholder)
async function sendOrderConfirmationEmail(email, order) {
  console.log(`Order confirmation email would be sent to ${email} for order ${order.orderNumber}`);
  return true;
}

// Helper function to get next steps
function getNextSteps(orderStatus) {
  const steps = {
    pending: [
      'Complete payment verification',
      'Process order confirmation',
      'Prepare items for shipping'
    ],
    confirmed: [
      'Order confirmation sent',
      'Items being prepared for shipping',
      'Tracking information will be provided'
    ],
    cancelled: [
      'Order has been cancelled',
      'Refund will be processed if payment was made',
      'Contact support for assistance'
    ]
  };
  
  return steps[orderStatus] || ['Order processing in progress'];
}

// Helper functions for device detection
function getOrderSource(req) {
  if (req.headers['x-mobile-app']) return 'mobile_app';
  if (req.headers['x-api-key']) return 'api';
  return 'web';
}

function getDeviceType(userAgent) {
  if (!userAgent) return 'desktop';
  if (/Mobile|Android|iPhone/.test(userAgent)) return 'mobile';
  if (/Tablet|iPad/.test(userAgent)) return 'tablet';
  return 'desktop';
}

function getBrowser(userAgent) {
  if (!userAgent) return 'Unknown';
  if (/Chrome/.test(userAgent)) return 'Chrome';
  if (/Firefox/.test(userAgent)) return 'Firefox';
  if (/Safari/.test(userAgent)) return 'Safari';
  if (/Edge/.test(userAgent)) return 'Edge';
  return 'Unknown';
}

function getOS(userAgent) {
  if (!userAgent) return 'Unknown';
  if (/Windows/.test(userAgent)) return 'Windows';
  if (/Mac/.test(userAgent)) return 'macOS';
  if (/Linux/.test(userAgent)) return 'Linux';
  if (/Android/.test(userAgent)) return 'Android';
  if (/iOS/.test(userAgent)) return 'iOS';
  return 'Unknown';
}

module.exports = {
  createOrder
};