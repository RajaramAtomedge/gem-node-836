# Express Backend Service

A production-ready Node.js Express backend service with MongoDB integration.

## Features

- 🚀 Express.js server with modern middleware
- 🗄️ MongoDB integration with Mongoose
- 🔒 Security middleware (Helmet, CORS)
- 📝 Request logging with Morgan
- 🛡️ Comprehensive error handling
- 📁 Well-organized project structure
- 🔄 Graceful shutdown handling
- ⚡ Development setup with nodemon

## Project Structure

```
src/
├── controllers/     # Business logic
├── middleware/      # Custom middleware
├── models/         # Database models
├── routes/         # API routes
└── web.js          # Main application file
```

## Getting Started

### Prerequisites

- Node.js >= 16.0.0
- MongoDB (local or cloud instance)

### Installation

1. Clone the repository
2. Install dependencies:
   ```bash
   npm install
   ```

3. Create environment file:
   ```bash
   cp .env.example .env
   ```

4. Update the `.env` file with your configuration

5. Start the development server:
   ```bash
   npm run dev
   ```

### Production

To run in production:

```bash
npm start
```

## Environment Variables

- `PORT`: Server port (default: 3000)
- `NODE_ENV`: Environment (development/production)
- `MONGODB_URI`: MongoDB connection string
- `ALLOWED_ORIGINS`: Comma-separated list of allowed CORS origins

## API Endpoints

- `GET /`: Welcome message and API information
- `GET /health`: Health check endpoint

## Development

### Adding New Routes

1. Create a route file in `src/routes/`
2. Create corresponding controller in `src/controllers/`
3. Add models in `src/models/` if needed
4. Import and use the route in `src/web.js`

### Error Handling

The application includes comprehensive error handling middleware that handles:
- Mongoose validation errors
- MongoDB duplicate key errors
- Cast errors (invalid ObjectId)
- JWT errors (when implemented)
- Generic server errors

## License

MIT License
