from pathlib import Path

from pydantic_settings import BaseSettings

# 仓库根目录。env_file 用绝对路径, 这样无论从 backend/ 还是根目录启动 uvicorn,
# 根 .env 与 backend/.env 都能被读到(旧的相对 ".env" 只在 backend/ 下生效)。
REPO_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    db_host: str = "localhost"
    db_port: int = 3306
    db_user: str = "root"
    db_password: str = ""
    db_name: str = "igem_terpene"
    # NCBI BLAST+ 二进制所在目录(含 blastp.exe/makeblastdb.exe)。空串 = 依赖系统 PATH。
    blast_bin_dir: str = "blast_bin"
    # BLAST subject 库工作目录(fasta + makeblastdb 产物 + 签名缓存)。
    # 若最终路径含非 ASCII 字符(BLAST+ 的 LMDB 库无法写入),blast_service 会自动改用系统临时目录。
    blast_work_dir: str = "blast_work"
    assistant_api_key: str = ""
    assistant_model: str = "gpt-4.1-mini"
    # DeepSeek 官方地址使用 /chat/completions，其他地址使用 /responses。
    assistant_base_url: str = "https://api.openai.com/v1"

    @property
    def db_url(self) -> str:
        return (
            f"mysql+aiomysql://{self.db_user}:{self.db_password}"
            f"@{self.db_host}:{self.db_port}/{self.db_name}"
            f"?charset=utf8mb4"
        )

    class Config:
        env_file = (str(REPO_ROOT / ".env"), str(REPO_ROOT / "backend" / ".env"))
        env_prefix = "IGEM_"


settings = Settings()
