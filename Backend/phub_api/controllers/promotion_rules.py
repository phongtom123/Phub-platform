from fastapi import APIRouter, Depends, Path, Request, Response
from starlette.concurrency import run_in_threadpool

from phub_api.dependencies.origin import check_origin
from phub_api.dependencies.promotion_rules import get_service
from phub_api.schemas.api_contracts import READ_ERRORS, WRITE_ERRORS
from phub_api.schemas.promotion_rules import PromotionRuleSave
from phub_api.services.promotion_rules import PromotionRulesService


router = APIRouter(prefix="/api/staff/promotions/rules", tags=["Admin · Khuyến mãi"])


@router.get("/{voucher_id}", response_model=PromotionRuleSave, responses=READ_ERRORS, summary="Chi tiết quy tắc và danh sách đối tượng áp dụng (nhân viên)")
def read_rule(response: Response, voucher_id: int = Path(ge=1), service: PromotionRulesService = Depends(get_service)):
    response.headers["Cache-Control"] = "no-store"
    return service.read(voucher_id)


@router.post("", status_code=201, response_model=PromotionRuleSave, responses=WRITE_ERRORS, summary="Tạo quy tắc có mã và các điều kiện trong một transaction")
async def create_rule(request: Request, response: Response, body: PromotionRuleSave,
                      service: PromotionRulesService = Depends(get_service)):
    check_origin(request)
    response.headers["Cache-Control"] = "no-store"
    return await run_in_threadpool(service.save, body)


@router.put("/{voucher_id}", response_model=PromotionRuleSave, responses=WRITE_ERRORS, summary="Thay thế quy tắc và danh sách đối tượng một cách nguyên tử")
async def update_rule(request: Request, response: Response, body: PromotionRuleSave, voucher_id: int = Path(ge=1),
                      service: PromotionRulesService = Depends(get_service)):
    check_origin(request)
    response.headers["Cache-Control"] = "no-store"
    return await run_in_threadpool(service.save, body, voucher_id)
