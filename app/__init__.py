import os
# The sums here are small. Extra threads would only wait for each other, which is costly on a small server.
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
