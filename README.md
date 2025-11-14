# PCI Compliance Server

A secure API server for collecting and managing PCI compliance reports from distributed agents.

## Features

- **Secure API**: HTTPS with optional client certificate authentication
- **Database Support**: SQLite and PostgreSQL
- **Audit Logging**: Comprehensive audit trails for compliance
- **Rate Limiting**: Protection against abuse
- **Health Monitoring**: Built-in health check endpoints
- **Dashboard API**: Management and reporting endpoints

## Prerequisites

- Node.js 18.x or higher
- npm or yarn package manager
- PostgreSQL (optional, SQLite is default)

## Installation

1. Clone this repository:
```bash
git clone <repository-url>
cd pci-compliance-server
```

2. Install dependencies:
```bash
npm install
```

3. Copy environment configuration:
```bash
cp .env.example .env
```

4. Configure your environment variables in `.env`

5. Initialize the database:
```bash
npm run setup
```

## Configuration

### Environment Variables

Key configuration options:

```bash
# Server
NODE_ENV=production
HOST=0.0.0.0
PORT=8443

# Security
SSL_ENABLED=true
REQUIRE_CLIENT_CERT=true
REQUIRE_API_TOKEN=true
JWT_SECRET=your-secure-secret-here

# Database
DB_TYPE=postgresql
DB_HOST=localhost
DB_NAME=pci_compliance
DB_USER=pci_user
DB_PASSWORD=secure_password
```

### SSL/TLS Setup

For production deployment, SSL certificates are required:

```bash
# Generate self-signed certificates (development only)
openssl req -x509 -newkey rsa:4096 -keyout certs/server.key -out certs/server.crt -days 365 -nodes

# For client certificate authentication
openssl genrsa -out certs/ca.key 4096
openssl req -new -x509 -days 365 -key certs/ca.key -out certs/ca.crt
```

## Usage

### Development

Start the server in development mode:
```bash
npm run dev
```

### Production

Start the server:
```bash
npm start
```

### Database Operations

```bash
# Run migrations
npm run migrate

# Rollback migrations
npm run migrate:rollback

# Seed database
npm run seed

# Full setup
npm run setup
```

## API Endpoints

### Health Check
- `GET /api/health` - Basic health check
- `GET /api/health/detailed` - Detailed system health

### Authentication
- `POST /api/auth/login` - User authentication
- `POST /api/auth/logout` - User logout

### Reports
- `POST /api/reports` - Submit compliance report
- `GET /api/reports` - List reports (paginated)
- `GET /api/reports/:id` - Get specific report
- `PATCH /api/reports/:id/status` - Update report status
- `DELETE /api/reports/:id` - Delete report

### Agents
- `POST /api/agents/register` - Register/update agent
- `GET /api/agents` - List all agents
- `GET /api/agents/:id` - Get agent details
- `POST /api/agents/:id/heartbeat` - Agent heartbeat
- `PATCH /api/agents/:id/status` - Update agent status

### Dashboard
- `GET /api/dashboard/metrics` - Dashboard metrics
- `GET /api/dashboard/compliance` - Compliance summary

## Security Features

### Client Certificate Authentication

Configure client certificates for enhanced security:

```javascript
// Client certificate validation
requestCert: true,
rejectUnauthorized: true,
ca: [fs.readFileSync('certs/ca.crt')]
```

### API Token Authentication

Protect endpoints with API tokens:

```bash
# Request headers
Authorization: Bearer your-api-token
X-Client-ID: your-client-id
```

### Rate Limiting

Built-in rate limiting protects against abuse:

- General API: 100 requests per 15 minutes
- Report submission: 10 requests per minute

### Audit Logging

All actions are logged for compliance:

```json
{
  "action": "report_submitted",
  "timestamp": "2025-10-13T14:30:00.000Z",
  "agent_id": "agent-001",
  "operator": "john.doe",
  "ip": "192.168.1.100"
}
```

## Database Schema

### Tables

- **agents**: Registered scanning agents
- **reports**: PCI compliance scan reports
- **audit_log**: Audit trail for all actions
- **api_tokens**: API authentication tokens
- **compliance_metrics**: Daily compliance metrics

### Data Flow

```
Agent → API → Validation → Database → Audit Log
  ↓
Reports ← Dashboard ← Database
```

## Monitoring

### Health Checks

Monitor server health:

```bash
curl https://localhost:8443/api/health
```

Response:
```json
{
  "status": "healthy",
  "timestamp": "2025-10-13T14:30:00.000Z",
  "version": "1.0.0",
  "uptime": 3600,
  "database": "connected"
}
```

### Logging

Logs are written to:
- `logs/combined-YYYY-MM-DD.log` - All logs
- `logs/error-YYYY-MM-DD.log` - Error logs only
- `logs/audit-YYYY-MM-DD.log` - Audit logs (365 day retention)

### Metrics

Built-in metrics tracking:
- Total reports received
- Active agents
- Compliance findings
- System performance

## Development

### Running Tests

```bash
npm test
```

### Code Linting

```bash
npm run lint
npm run lint:fix
```

### Database Development

```bash
# Create new migration
npx knex migrate:make migration_name

# Create new seed
npx knex seed:make seed_name
```

## Deployment

### Docker Deployment

```dockerfile
FROM node:18-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production
COPY . .
CMD ["npm", "start"]
```

### Production Checklist

- [ ] Update JWT_SECRET to secure value
- [ ] Configure production database
- [ ] Set up SSL certificates
- [ ] Enable client certificate authentication
- [ ] Configure proper CORS origins
- [ ] Set up log rotation
- [ ] Configure monitoring/alerting
- [ ] Test backup/restore procedures

### Reverse Proxy (Nginx)

```nginx
server {
    listen 443 ssl http2;
    server_name pci-server.yourdomain.com;
    
    ssl_certificate /path/to/cert.pem;
    ssl_certificate_key /path/to/key.pem;
    
    location / {
        proxy_pass https://localhost:8443;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

## Compliance

This server is designed to support PCI DSS compliance requirements:

- **Data Security**: All sensitive data is encrypted in transit and at rest
- **Access Control**: Multi-factor authentication with certificates and tokens
- **Audit Logging**: Comprehensive audit trails with tamper evidence
- **Data Minimization**: Sensitive PAN data is masked in logs and reports
- **Monitoring**: Real-time monitoring and alerting capabilities

## Support

For issues and support:

1. Check the health endpoint: `GET /api/health/detailed`
2. Review application logs in `logs/` directory
3. Verify database connectivity
4. Check SSL certificate validity
5. Validate environment configuration

## License

This project is part of the PCI Compliance Agent system. See the main project documentation for licensing information.