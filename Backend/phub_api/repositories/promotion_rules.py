"""Only the staff API can read private recipient lists or replace a rule."""


class PromotionRulesRepository:
    def __init__(self, client):
        self.client = client

    def read(self, account_id, voucher_id):
        return self.client.rpc("staff_promotion_rule_read_v1", {
            "p_account_id": account_id, "p_voucher_id": voucher_id,
        }).execute().data

    def save(self, account_id, voucher_id, payload):
        return self.client.rpc("staff_promotion_rule_save_v1", {
            "p_account_id": account_id, "p_voucher_id": voucher_id, "p_payload": payload,
        }).execute().data
