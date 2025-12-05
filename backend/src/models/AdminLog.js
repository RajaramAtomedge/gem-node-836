const mongoose = require('mongoose');

const adminLogSchema = new mongoose.Schema({
  admin: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'Admin reference is required'],
    index: true
  },
  action: {
    type: String,
    required: [true, 'Action is required'],
    enum: [
      'view_products',
      'create_product',
      'update_product',
      'delete_product',
      'view_orders',
      'update_order',
      'cancel_order',
      'refund_order',
      'view_users',
      'create_user',
      'update_user',
      'deactivate_user',
      'view_analytics',
      'export_data',
      'system_config',
      'login',
      'logout'
    ],
    index: true
  },
  resource: {
    type: String,
    enum: ['product', 'order', 'user', 'analytics', 'system', 'auth'],
    required: [true, 'Resource type is required'],
    index: true
  },
  resourceId: {
    type: mongoose.Schema.Types.ObjectId,
    index: true
  },
  details: {
    method: {
      type: String,
      enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
    },
    endpoint: {
      type: String,
      trim: true
    },
    query: {
      type: mongoose.Schema.Types.Mixed
    },
    body: {
      type: mongoose.Schema.Types.Mixed
    },
    previousData: {
      type: mongoose.Schema.Types.Mixed
    },
    newData: {
      type: mongoose.Schema.Types.Mixed
    },
    affectedRecords: {
      type: Number,
      default: 0
    }
  },
  result: {
    status: {
      type: String,
      enum: ['success', 'failed', 'error'],
      required: true
    },
    statusCode: {
      type: Number,
      required: true
    },
    message: String,
    errorCode: String
  },
  metadata: {
    ipAddress: {
      type: String,
      required: true
    },
    userAgent: String,
    sessionId: String,
    requestId: String,
    duration: {
      type: Number,
      min: 0
    },
    browser: String,
    os: String,
    device: String
  },
  severity: {
    type: String,
    enum: ['low', 'medium', 'high', 'critical'],
    default: 'low',
    index: true
  },
  tags: [{
    type: String,
    trim: true
  }]
}, {
  timestamps: true
});

// Compound indexes for efficient querying
adminLogSchema.index({ admin: 1, createdAt: -1 });
adminLogSchema.index({ action: 1, createdAt: -1 });
adminLogSchema.index({ resource: 1, action: 1, createdAt: -1 });
adminLogSchema.index({ 'result.status': 1, createdAt: -1 });
adminLogSchema.index({ severity: 1, createdAt: -1 });

// TTL index to automatically delete logs older than 1 year
adminLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 31536000 });

// Static method to log admin action
adminLogSchema.statics.logAction = function(logData) {
  return this.create({
    admin: logData.admin,
    action: logData.action,
    resource: logData.resource,
    resourceId: logData.resourceId,
    details: {
      method: logData.method,
      endpoint: logData.endpoint,
      query: logData.query,
      body: logData.body,
      previousData: logData.previousData,
      newData: logData.newData,
      affectedRecords: logData.affectedRecords || 0
    },
    result: {
      status: logData.status,
      statusCode: logData.statusCode,
      message: logData.message,
      errorCode: logData.errorCode
    },
    metadata: {
      ipAddress: logData.ipAddress,
      userAgent: logData.userAgent,
      sessionId: logData.sessionId,
      requestId: logData.requestId,
      duration: logData.duration,
      browser: logData.browser,
      os: logData.os,
      device: logData.device
    },
    severity: logData.severity || 'low',
    tags: logData.tags || []
  });
};

// Static method to get admin activity stats
adminLogSchema.statics.getActivityStats = function(adminId, days = 30) {
  const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  
  return this.aggregate([
    {
      $match: {
        admin: new mongoose.Types.ObjectId(adminId),
        createdAt: { $gte: startDate }
      }
    },
    {
      $group: {
        _id: null,
        totalActions: { $sum: 1 },
        actionBreakdown: {
          $push: '$action'
        },
        resourceBreakdown: {
          $push: '$resource'
        },
        successfulActions: {
          $sum: { $cond: [{ $eq: ['$result.status', 'success'] }, 1, 0] }
        },
        failedActions: {
          $sum: { $cond: [{ $eq: ['$result.status', 'failed'] }, 1, 0] }
        },
        avgDuration: { $avg: '$metadata.duration' }
      }
    }
  ]);
};

// Static method to get security alerts
adminLogSchema.statics.getSecurityAlerts = function(hours = 24) {
  const startDate = new Date(Date.now() - hours * 60 * 60 * 1000);
  
  return this.find({
    createdAt: { $gte: startDate },
    $or: [
      { severity: 'high' },
      { severity: 'critical' },
      { 'result.status': 'failed' },
      { action: 'login' }
    ]
  })
  .populate('admin', 'firstName lastName email')
  .sort({ createdAt: -1 })
  .limit(100);
};

const AdminLog = mongoose.model('AdminLog', adminLogSchema);

module.exports = AdminLog;