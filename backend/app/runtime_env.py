from __future__ import annotations

import os

_APPLIED = False


def apply_runtime_env() -> None:
    """
    Configure single-thread BLAS/OpenCV/TFLite guards and headless matplotlib/TF
    environment variables before any heavy scientific or CV library is imported.
    Prevents thread oversubscription, OpenCL probing delays, and OOM spikes on
    constrained containers such as Render Free (0.1 vCPU, 512 MB RAM).
    """
    global _APPLIED
    if _APPLIED:
        return
    defaults = {
        "OMP_NUM_THREADS": "1",
        "OPENBLAS_NUM_THREADS": "1",
        "MKL_NUM_THREADS": "1",
        "NUMEXPR_NUM_THREADS": "1",
        "VECLIB_MAXIMUM_THREADS": "1",
        "OPENCV_OPENCL_RUNTIME": "disabled",
        "OPENCV_LOG_LEVEL": "SILENT",
        "TF_CPP_MIN_LOG_LEVEL": "3",
        "GLOG_minloglevel": "3",
        "MEDIAPIPE_DISABLE_GPU": "1",
        "MPLBACKEND": "Agg",
        "MPLCONFIGDIR": "/tmp/matplotlib",
        "PYTHONUNBUFFERED": "1",
    }
    for key, value in defaults.items():
        os.environ.setdefault(key, value)
    _APPLIED = True


apply_runtime_env()
