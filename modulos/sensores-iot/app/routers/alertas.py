from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.schemas.alerta import AlertaResponse
from app.services import meteorologia_service as service

router = APIRouter(prefix="/alertas", tags=["Alertas"])


@router.get("", response_model=list[AlertaResponse], summary="Listar alertas (ativos por padrão)")
def listar_alertas(apenas_ativos: bool = True, db: Session = Depends(get_db)):
    return service.listar_alertas(db, apenas_ativos)


@router.patch("/{alerta_id}/resolver", response_model=AlertaResponse, summary="Marcar um alerta como resolvido")
def resolver_alerta(alerta_id: int, db: Session = Depends(get_db)):
    return service.resolver_alerta(db, alerta_id)
