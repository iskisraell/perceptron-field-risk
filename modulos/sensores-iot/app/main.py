from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.core.config import settings
from app.core.database import Base, engine
from app.routers import sensores, leituras, alertas

# Em produção isso é feito via Alembic (ver /alembic). Mantido aqui como
# fallback de conveniência para rodar o projeto localmente sem migrations.
Base.metadata.create_all(bind=engine)

app = FastAPI(
    title=settings.app_name,
    description=(
        "API para coleta e persistência de dados de sensores meteorológicos "
        "(ESP32 + DHT22/BMP280), com geração automática de alertas quando "
        "leituras ultrapassam limiares configurados."
    ),
    version="1.0.0",
)

app.include_router(sensores.router)
app.include_router(leituras.router)
app.include_router(alertas.router)


@app.exception_handler(Exception)
async def erro_inesperado_handler(request: Request, exc: Exception):
    """
    Captura qualquer exceção não tratada explicitamente nas rotas/serviços
    e garante que a API sempre responda 500 com um corpo JSON consistente,
    em vez de vazar stack trace ou derrubar o processo.
    """
    return JSONResponse(
        status_code=500,
        content={"detail": "Erro interno inesperado. Tente novamente mais tarde."},
    )


@app.get("/", tags=["Status"], summary="Health check")
def raiz():
    return {"status": "ok", "app": settings.app_name}
