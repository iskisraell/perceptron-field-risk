from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, declarative_base

from app.core.config import settings

# connect_args só é necessário para SQLite (permite uso multi-thread com o uvicorn).
connect_args = {"check_same_thread": False} if "sqlite" in settings.database_url else {}

engine = create_engine(settings.database_url, connect_args=connect_args)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def get_db():
    """
    Dependency do FastAPI: abre uma sessão por requisição e garante o fechamento,
    mesmo se a rota lançar exceção.
    """
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
