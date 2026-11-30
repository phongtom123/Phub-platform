from fastapi import Depends

from phub_api.config.database import get_supabase
from phub_api.dependencies.auth import current_user
from phub_api.repositories.promotion_rules import PromotionRulesRepository
from phub_api.services.promotion_rules import PromotionRulesService


def get_service(user=Depends(current_user), db=Depends(get_supabase)):
    return PromotionRulesService(PromotionRulesRepository(db), user)
