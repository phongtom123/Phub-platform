from contextlib import asynccontextmanager

from fastapi import FastAPI
from phub_api.controllers.admin_operations import router as admin_operations_router
from phub_api.controllers.admin_order_detail import router as admin_order_detail_router
from phub_api.controllers.pricing import router as pricing_router
from phub_api.controllers.promotion_rules import router as promotion_rules_router
from phub_api.controllers.catalog import router as catalog_router
from phub_api.controllers.legacy import router as legacy_router
from phub_api.controllers.auth import router as auth_router
from phub_api.controllers.tables import router as tables_router
from phub_api.middleware.cors import register_cors
from phub_api.controllers.orders import router as orders_router
from phub_api.controllers.payments import router as payments_router
from phub_api.controllers.commerce import router as commerce_router
from phub_api.controllers.health import router as health_router
from phub_api.controllers.admin_accounts import router as admin_accounts_router
from phub_api.controllers.media import router as media_router
from phub_api.controllers.media import customer_router as customer_media_router
from phub_api.controllers.crm import router as crm_router
from phub_api.controllers.crm_analytics import router as crm_analytics_router
from phub_api.controllers.support import router as support_router
from phub_api.controllers.invoice_claims import router as invoice_claims_router
from phub_api.controllers.engagement import router as engagement_router
from phub_api.controllers.warehouse_drafts import router as warehouse_drafts_router
from phub_api.controllers.warehouse import router as warehouse_router
from phub_api.middleware.errors import register_errors
from phub_api.config.database import close_supabase
from phub_api.config.openapi import DESCRIPTION, TAGS, install_openapi


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        yield
    finally:
        close_supabase()


app = FastAPI(
    lifespan=lifespan,
    title="Phub Platform API",
    version="0.3.0",
    description=DESCRIPTION,
    openapi_tags=TAGS + [
        {"name": "Staff · Liên kết hóa đơn", "description": "Nhân viên xác minh hóa đơn tại quầy và liên kết đúng khách hàng."},
        {"name": "CRM · Khảo sát và đánh giá", "description": "Nhân viên vận hành khảo sát/đánh giá; ADMIN xem thống kê; khách chỉ dùng dữ liệu của mình."},
        {"name": "Admin · CRM", "description": "Hồ sơ khách và đơn hàng liên quan; chỉ ADMIN."},
        {"name": "Admin · CRM Analytics", "description": "Thống kê phân tích tệp khách hàng và thị hiếu; chỉ ADMIN."},
        {"name": "Admin · Hỗ trợ khách hàng", "description": "Tiếp nhận và xử lý ticket phản hồi của khách."},
        {"name": "Customer · Hỗ trợ", "description": "Khách gửi và xem ticket thuộc chính mình."},
        {"name": "Customer Orders", "description": "Customer order creation and idempotent retries."},
        {"name": "Customer Payments", "description": "Customer payment requests and status."},
        {"name": "Customer Shopping", "description": "Customer profile, cart, checkout and order history."},
    ],
    swagger_ui_parameters={"defaultModelsExpandDepth": -1, "docExpansion": "none", "filter": True,
                           "displayRequestDuration": True, "withCredentials": True, "persistAuthorization": False},
)

register_cors(app)
app.include_router(admin_operations_router)
app.include_router(admin_order_detail_router)
app.include_router(pricing_router)
app.include_router(promotion_rules_router)

app.include_router(catalog_router)
app.include_router(auth_router)
app.include_router(tables_router)
app.include_router(orders_router)
app.include_router(payments_router)
app.include_router(commerce_router)
app.include_router(health_router)
app.include_router(admin_accounts_router)
app.include_router(media_router)
app.include_router(customer_media_router)
app.include_router(crm_router)
app.include_router(crm_analytics_router)
app.include_router(support_router)
app.include_router(invoice_claims_router)
app.include_router(engagement_router)
app.include_router(warehouse_drafts_router)
app.include_router(warehouse_router)
app.include_router(legacy_router)
register_errors(app)


install_openapi(app)
